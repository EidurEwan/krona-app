import { inTransaction } from './db.js';
import { sha256Hex } from './hash.js';
import { detectTransfers, forgetTransactions } from './transfers.js';

const MAX_FILENAME_LENGTH = 200;

// Remembers which file each transaction came from. Statements overlap, so one transaction can belong to several.
export function recordImport(db, accountId, { filename, contents, rows, balance }) {
  const hash = sha256Hex(contents);
  const name = String(filename ?? '').trim().slice(0, MAX_FILENAME_LENGTH) || 'Imported file';
  inTransaction(db, () => {
    db.prepare(`
      INSERT OR IGNORE INTO imports (account_id, filename, file_hash, imported_at, balance_minor, balance_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(accountId, name, hash, new Date().toISOString(), balance?.balanceMinor ?? null, balance?.date ?? null);
    const { id } = db.prepare('SELECT id FROM imports WHERE account_id = ? AND file_hash = ?').get(accountId, hash);
    const find = db.prepare('SELECT id FROM transactions WHERE account_id = ? AND external_id = ?');
    const add = db.prepare('INSERT OR IGNORE INTO import_transactions (import_id, transaction_id) VALUES (?, ?)');
    for (const row of rows) add.run(id, find.get(accountId, row.externalId).id);
  });
}

export function getImportsByAccount(db) {
  const rows = db.prepare(`
    SELECT i.id, i.account_id, i.filename, i.imported_at,
      COUNT(it.transaction_id) AS transaction_count,
      COALESCE(SUM(NOT EXISTS (
        SELECT 1 FROM import_transactions other
        WHERE other.transaction_id = it.transaction_id AND other.import_id != i.id
      )), 0) AS unique_count
    FROM imports i LEFT JOIN import_transactions it ON it.import_id = i.id
    GROUP BY i.id ORDER BY i.imported_at DESC, i.id DESC
  `).all();
  const byAccount = new Map();
  for (const { account_id: accountId, ...row } of rows) {
    byAccount.set(accountId, [...(byAccount.get(accountId) ?? []), row]);
  }
  return byAccount;
}

function refreshBalance(db, accountId) {
  const latest = db.prepare(`
    SELECT balance_minor, balance_date FROM imports
    WHERE account_id = ? AND balance_minor IS NOT NULL
    ORDER BY balance_date DESC, id DESC LIMIT 1
  `).get(accountId);
  db.prepare('UPDATE accounts SET balance_minor = ?, balance_date = ? WHERE id = ?')
    .run(latest?.balance_minor ?? null, latest?.balance_date ?? null, accountId);
}

function removeAccountRow(db, accountId) {
  db.prepare('DELETE FROM imports WHERE account_id = ?').run(accountId);
  db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
}

// Removes a file's transactions, except any that another file also contains. Returns null if there's no such file.
export function deleteImport(db, importId) {
  const result = inTransaction(db, () => {
    const file = db.prepare('SELECT account_id FROM imports WHERE id = ?').get(importId);
    if (!file) return null;
    const ids = db.prepare(`
      SELECT transaction_id AS id FROM import_transactions it
      WHERE import_id = ? AND NOT EXISTS (
        SELECT 1 FROM import_transactions other
        WHERE other.transaction_id = it.transaction_id AND other.import_id != it.import_id
      )
    `).all(importId).map((r) => r.id);
    forgetTransactions(db, ids);
    db.prepare('DELETE FROM import_transactions WHERE import_id = ?').run(importId);
    db.prepare('DELETE FROM imports WHERE id = ?').run(importId);

    const left = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE account_id = ?').get(file.account_id).n;
    if (left === 0) removeAccountRow(db, file.account_id);
    else refreshBalance(db, file.account_id);
    return { deleted: ids.length, accountRemoved: left === 0 };
  });
  return result && { ...result, transfers: detectTransfers(db) };
}

export function deleteAccount(db, accountId) {
  const result = inTransaction(db, () => {
    if (!db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(accountId)) return null;
    const ids = db.prepare('SELECT id FROM transactions WHERE account_id = ?').all(accountId).map((r) => r.id);
    forgetTransactions(db, ids);
    removeAccountRow(db, accountId);
    return { deleted: ids.length };
  });
  return result && { ...result, transfers: detectTransfers(db) };
}
