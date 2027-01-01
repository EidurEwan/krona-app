import { fold, guessPurpose } from './categorize.js';
import { contentIds, getAccounts, getSession, inTransaction, insertTransactions } from './db.js';
import { parseStatement } from './csv.js';
import { recordImport } from './imports.js';
import { claimSweeps } from './sweep.js';
import { detectTransfers } from './transfers.js';

const FIRST_SYNC_DAYS = 365;
const OVERLAP_DAYS = 7;
const BALANCE_PREFERENCE = ['ITAV', 'CLAV', 'XPCD', 'ITBD', 'CLBD', 'OPBD'];

// Savings accounts by their usual names: sparnaður, sparireikningur, vaxtareikningur, framtíðarreikningur, school accounts.
export const guessKind = (name) => (/spar|saving|vaxt|framt[ií]\S*reikn|school|sk[oó]la/i.test(name) ? 'savings' : 'spending');

const toMinor = (amount) => Math.round(Number(amount) * 100);
const daysAgo = (days, from = new Date()) =>
  new Date(from.getTime() - days * 86_400_000).toISOString().slice(0, 10);

export function normalizeBankTransaction(t, nextContentId) {
  const raw = toMinor(t.transaction_amount?.amount ?? 0);
  let amountMinor = raw;
  if (t.credit_debit_indicator === 'DBIT') amountMinor = -Math.abs(raw);
  else if (t.credit_debit_indicator === 'CRDT') amountMinor = Math.abs(raw);

  const counterparty = amountMinor < 0 ? t.creditor?.name : t.debtor?.name;
  const remittance = (t.remittance_information ?? []).join(' ').trim();
  const date = t.booking_date || t.value_date || t.transaction_date;
  const description = counterparty || remittance || t.bank_transaction_code?.description || t.note || '(no description)';
  return {
    externalId: t.entry_reference || t.transaction_id || nextContentId(date, amountMinor, description),
    date,
    amountMinor,
    currency: t.transaction_amount?.currency || 'ISK',
    description,
    details: counterparty ? remittance : '',
  };
}

function accountLabel(a) {
  const iban = a.account_id?.iban;
  const suffix = iban ? ` ••${iban.slice(-4)}` : '';
  return `${a.name || a.product || a.details || 'Account'}${suffix}`;
}

export async function completeAuth(db, bank, code) {
  const session = await bank.createSession(code);
  const accounts = session.accounts ?? [];
  inTransaction(db, () => {
    db.prepare('INSERT OR REPLACE INTO bank_session (id, session_id, valid_until) VALUES (1, ?, ?)')
      .run(session.session_id, session.access?.valid_until ?? '');
    // Account uids change with every consent; identification_hash stays put, so history is kept.
    db.exec("UPDATE accounts SET uid = NULL WHERE source = 'bank'");
    const upsert = db.prepare(`
      INSERT INTO accounts (id, uid, source, name, currency, kind, purpose) VALUES (?, ?, 'bank', ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET uid = excluded.uid, name = excluded.name, currency = excluded.currency
    `);
    for (const a of accounts) {
      upsert.run(a.identification_hash || a.uid, a.uid, accountLabel(a), a.currency || 'ISK', guessKind(accountLabel(a)), guessPurpose(accountLabel(a)));
    }
  });
  return accounts.length;
}

export async function syncBank(db, bank) {
  const session = getSession(db);
  if (!session) throw new Error('No bank connection yet. Connect Íslandsbanki first.');
  if (session.valid_until && new Date(session.valid_until) < new Date()) {
    throw new Error('Your bank consent has expired. Connect Íslandsbanki again to renew it.');
  }

  const result = { added: 0, accounts: 0, errors: [] };
  for (const account of getAccounts(db).filter((a) => a.source === 'bank' && a.uid)) {
    try {
      const dateFrom = account.last_synced_at
        ? daysAgo(OVERLAP_DAYS, new Date(account.last_synced_at))
        : daysAgo(FIRST_SYNC_DAYS);
      const nextContentId = contentIds();
      for await (const page of bank.transactionPages(account.uid, dateFrom)) {
        const rows = page.map((t) => normalizeBankTransaction(t, nextContentId)).filter((t) => t.date);
        result.added += insertTransactions(db, account.id, rows);
      }
      const { balances = [] } = await bank.getBalances(account.uid);
      const balance = BALANCE_PREFERENCE.map((type) => balances.find((b) => b.balance_type === type)).find(Boolean) ?? balances[0];
      db.prepare('UPDATE accounts SET balance_minor = COALESCE(?, balance_minor), balance_date = COALESCE(?, balance_date), last_synced_at = ? WHERE id = ?')
        .run(
          balance ? toMinor(balance.balance_amount.amount) : null,
          balance ? balance.reference_date ?? new Date().toISOString().slice(0, 10) : null,
          new Date().toISOString(),
          account.id,
        );
      result.accounts++;
    } catch (err) {
      result.errors.push(`${account.name}: ${err.message}`);
    }
  }
  result.transfers = detectTransfers(db);
  // A leftover you said you'd move to savings may have arrived: count it in the month it came from.
  claimSweeps(db);
  return result;
}

export function importCsv(db, buffer, accountName, filename) {
  const { transactions, skipped } = parseStatement(buffer);
  if (!transactions.length) throw new Error('No transactions found in that file.');

  const name = accountName?.trim() || 'Imported account';
  const id = `csv:${fold(name)}`;
  const currency = transactions[0].currency;
  db.prepare("INSERT OR IGNORE INTO accounts (id, source, name, currency, kind, purpose) VALUES (?, 'csv', ?, ?, ?, ?)").run(id, name, currency, guessKind(name), guessPurpose(name));

  const nextContentId = contentIds();
  const rows = transactions.map((t) => ({ ...t, externalId: nextContentId(t.date, t.amountMinor, t.description) }));
  const added = insertTransactions(db, id, rows);

  // Statements may list newest first or oldest first; pick the balance at the file's latest end.
  const withBalance = transactions.filter((t) => t.balanceMinor !== null);
  const newestFirst = withBalance.length && withBalance[0].date >= withBalance.at(-1).date;
  const latest = newestFirst ? withBalance[0] : withBalance.at(-1);
  recordImport(db, id, { filename, contents: buffer, rows, balance: latest });
  if (latest) {
    db.prepare(`
      UPDATE accounts SET balance_minor = ?, balance_date = ?
      WHERE id = ? AND (balance_date IS NULL OR balance_date <= ?)
    `).run(latest.balanceMinor, latest.date, id, latest.date);
  }
  db.prepare('UPDATE accounts SET last_synced_at = ? WHERE id = ?').run(new Date().toISOString(), id);

  return { added, duplicates: transactions.length - added, skipped, account: name, transfers: detectTransfers(db) };
}
