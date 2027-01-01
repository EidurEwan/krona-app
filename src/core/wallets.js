import { CATEGORIES, EXCLUDED_FROM_TOTALS, fold, merchantKey } from './categorize.js';
import { inTransaction, insertTransactions } from './db.js';
import { forgetTransactions } from './transfers.js';

const IS_ENTERED = "external_id LIKE 'm:%'";
let counter = 0;
const enteredId = () => `m:${Date.now().toString(36)}:${(counter++).toString(36)}:${Math.random().toString(36).slice(2, 8)}`;

// A statement or bank balance already includes what it reports, so only hand-entered
// transactions on or after its date move it. Hand-made wallets have no date: every entry counts.
export function walletBalance(db, account) {
  if (account.balance_minor === null || account.balance_minor === undefined) return null;
  const { moved } = db.prepare(`
    SELECT COALESCE(SUM(amount_minor), 0) AS moved FROM transactions
    WHERE account_id = ?1 AND ${IS_ENTERED} AND (?2 IS NULL OR date >= ?2)
  `).get(account.id, account.balance_date ?? null);
  return account.balance_minor + moved;
}

export function getWallets(db) {
  return db.prepare("SELECT * FROM accounts ORDER BY CASE kind WHEN 'spending' THEN 0 WHEN 'savings' THEN 1 ELSE 2 END, name").all()
    .map((a) => ({ ...a, balance: walletBalance(db, a) }));
}

export function netWorth(db, currency) {
  const wallets = getWallets(db).filter((w) => w.currency === currency && w.balance !== null);
  const sum = (list) => list.reduce((total, w) => total + w.balance, 0);
  return {
    total: sum(wallets),
    spending: sum(wallets.filter((w) => w.kind === 'spending')),
    savings: sum(wallets.filter((w) => w.kind === 'savings')),
    other: sum(wallets.filter((w) => w.kind === 'other')),
  };
}

export function createWallet(db, { name, kind = 'spending', currency = 'ISK', balanceMinor = 0 }) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('Give the wallet a name.');
  const id = `manual:${fold(clean)}`;
  if (db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(id)) throw new Error('You already have a wallet with that name.');
  db.prepare("INSERT INTO accounts (id, source, name, currency, kind, balance_minor) VALUES (?, 'manual', ?, ?, ?, ?)")
    .run(id, clean, currency, kind, balanceMinor);
  return id;
}

export function updateWallet(db, id, { name, kind }) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('Give the wallet a name.');
  db.prepare('UPDATE accounts SET name = ?, kind = ? WHERE id = ?').run(clean, kind, id);
}

// How a wallet grows each year: 'interest' (a savings account) or 'market' (funds, ETFs, shares).
// The rate is in basis points, so 5.5% is 550. Market returns are an assumption, never a promise.
// What money moved into the wallet counts as in the budget: a spending category, Savings,
// 'none' for nothing, or null to go by the wallet's kind.
export function setWalletPurpose(db, id, purpose) {
  if (purpose !== null && purpose !== 'none') {
    const category = db.prepare('SELECT kind FROM categories WHERE name = ?').get(purpose);
    if (!category || category.kind !== 'expense') throw new Error('Choose a spending category.');
  }
  db.prepare('UPDATE accounts SET purpose = ? WHERE id = ?').run(purpose, id);
}

export function setWalletGrowth(db, id, { rateBp, kind }) {
  if (!Number.isFinite(rateBp) || rateBp < 0 || rateBp > 5000) throw new Error('Enter a yearly rate between 0 and 50%.');
  if (rateBp > 0 && !['interest', 'market'].includes(kind)) throw new Error('Choose interest or investments.');
  db.prepare('UPDATE accounts SET growth_bp = ?, growth_kind = ? WHERE id = ?').run(Math.round(rateBp), rateBp > 0 ? kind : null, id);
}

// Sets what the wallet holds right now, keeping any hand-entered transactions in the sum.
export function setWalletBalance(db, id, targetMinor, today) {
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
  if (!account) throw new Error('Wallet not found.');
  const date = account.source === 'manual' ? null : account.balance_date ?? today;
  const moved = walletBalance(db, { ...account, balance_minor: 0, balance_date: date });
  db.prepare('UPDATE accounts SET balance_minor = ?, balance_date = ? WHERE id = ?').run(targetMinor - moved, date, id);
}

function requireCategory(db, category) {
  if (!db.prepare('SELECT 1 FROM categories WHERE name = ?').get(category)) throw new Error('Unknown category.');
}

// amountMinor is signed: negative is money out.
export function addTransaction(db, { accountId, date, amountMinor, description, details = '', category }) {
  const clean = String(description ?? '').trim() || category;
  if (!amountMinor) throw new Error('Enter an amount.');
  requireCategory(db, category);
  const account = db.prepare('SELECT currency FROM accounts WHERE id = ?').get(accountId);
  if (!account) throw new Error('Choose a wallet.');
  const externalId = enteredId();
  return inTransaction(db, () => {
    insertTransactions(db, accountId, [{ externalId, date, amountMinor, currency: account.currency, description: clean, details }]);
    db.prepare('UPDATE transactions SET category = ?, manual = 1 WHERE account_id = ? AND external_id = ?').run(category, accountId, externalId);
    return db.prepare('SELECT id FROM transactions WHERE account_id = ? AND external_id = ?').get(accountId, externalId).id;
  });
}

export function updateEnteredTransaction(db, id, { date, amountMinor, description, details = '', category, accountId }) {
  const tx = db.prepare(`SELECT id FROM transactions WHERE id = ? AND ${IS_ENTERED}`).get(id);
  if (!tx) throw new Error('Only transactions you entered yourself can be edited.');
  if (!amountMinor) throw new Error('Enter an amount.');
  requireCategory(db, category);
  const clean = String(description ?? '').trim() || category;
  db.prepare('UPDATE transactions SET date = ?, amount_minor = ?, description = ?, details = ?, desc_key = ?, search_text = ?, category = ?, account_id = ? WHERE id = ?')
    .run(date, amountMinor, clean, details, merchantKey(clean), fold(`${clean} ${details}`), category, accountId, id);
}

export function deleteEnteredTransaction(db, id) {
  const tx = db.prepare(`SELECT id FROM transactions WHERE id = ? AND ${IS_ENTERED}`).get(id);
  if (!tx) throw new Error('Imported transactions come back on the next import, so only ones you entered can be deleted.');
  inTransaction(db, () => {
    const link = db.prepare('SELECT out_tx_id, in_tx_id FROM transfer_links WHERE out_tx_id = ? OR in_tx_id = ?').get(id, id);
    // Both sides of a transfer between wallets were entered together, so they go together.
    forgetTransactions(db, link ? [link.out_tx_id, link.in_tx_id] : [id]);
  });
}

export function addTransfer(db, { fromId, toId, date, amountMinor, description }) {
  if (fromId === toId) throw new Error('Choose two different wallets.');
  if (!(amountMinor > 0)) throw new Error('Enter an amount.');
  const from = db.prepare('SELECT name, currency FROM accounts WHERE id = ?').get(fromId);
  const to = db.prepare('SELECT name, currency FROM accounts WHERE id = ?').get(toId);
  if (!from || !to) throw new Error('Choose two wallets.');
  if (from.currency !== to.currency) throw new Error('Those wallets use different currencies.');
  const label = String(description ?? '').trim() || `${from.name} to ${to.name}`;
  return inTransaction(db, () => {
    const outId = addTransaction(db, { accountId: fromId, date, amountMinor: -amountMinor, description: label, category: EXCLUDED_FROM_TOTALS });
    const inId = addTransaction(db, { accountId: toId, date, amountMinor, description: label, category: EXCLUDED_FROM_TOTALS });
    db.prepare('INSERT INTO transfer_links (out_tx_id, in_tx_id, out_prev_category, in_prev_category) VALUES (?, ?, ?, ?)')
      .run(outId, inId, EXCLUDED_FROM_TOTALS, EXCLUDED_FROM_TOTALS);
    return outId;
  });
}

export function getCategories(db) {
  return db.prepare('SELECT * FROM categories ORDER BY sort, name').all();
}

export function addCategory(db, { name, head, kind = 'expense', icon = 'pricetag' }) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('Name the category.');
  if (db.prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE').get(clean)) throw new Error('That category already exists.');
  db.prepare('INSERT INTO categories (name, kind, head, icon, sort) VALUES (?, ?, ?, ?, ?)').run(clean, kind, head, icon, CATEGORIES.length + 1);
}

// The category's transactions fall back to Uncategorized, so totals don't lose them.
export function deleteCategory(db, name) {
  const row = db.prepare('SELECT builtin FROM categories WHERE name = ?').get(name);
  if (!row || row.builtin) throw new Error('Built-in categories stay.');
  inTransaction(db, () => {
    db.prepare("UPDATE transactions SET category = 'Uncategorized', manual = 0 WHERE category = ?").run(name);
    db.prepare('DELETE FROM budget_lines WHERE category = ?').run(name);
    db.prepare('DELETE FROM rules WHERE category = ?').run(name);
    db.prepare('DELETE FROM categories WHERE name = ?').run(name);
  });
}

export const getRules = (db) => db.prepare('SELECT pattern, category FROM rules ORDER BY pattern').all();
export const deleteRule = (db, pattern) => db.prepare('DELETE FROM rules WHERE pattern = ?').run(pattern);

export function getSetting(db, key, fallback = null) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? fallback;
}
export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}
