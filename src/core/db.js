import { CATEGORY_META, CATEGORIES, categorize, fold, guessPurpose, merchantKey, NOT_SPENDING_SQL } from './categorize.js';
import { sha256Hex } from './hash.js';
import { countedMonthSql, payday } from './payday.js';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    uid TEXT,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    currency TEXT NOT NULL,
    balance_minor INTEGER,
    balance_date TEXT,
    last_synced_at TEXT,
    kind TEXT NOT NULL DEFAULT 'spending',
    growth_bp INTEGER NOT NULL DEFAULT 0,
    growth_kind TEXT
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    external_id TEXT NOT NULL,
    date TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    currency TEXT NOT NULL,
    description TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    desc_key TEXT NOT NULL,
    search_text TEXT NOT NULL,
    category TEXT NOT NULL,
    manual INTEGER NOT NULL DEFAULT 0,
    UNIQUE (account_id, external_id)
  );
  CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
  CREATE TABLE IF NOT EXISTS rules (pattern TEXT PRIMARY KEY, category TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS bank_session (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    session_id TEXT NOT NULL,
    valid_until TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pending_auth (state TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS transfer_links (
    id INTEGER PRIMARY KEY,
    out_tx_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id),
    in_tx_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id),
    out_prev_category TEXT NOT NULL,
    in_prev_category TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS transfer_rejections (
    out_tx_id INTEGER NOT NULL REFERENCES transactions(id),
    in_tx_id INTEGER NOT NULL REFERENCES transactions(id),
    PRIMARY KEY (out_tx_id, in_tx_id)
  );
  CREATE TABLE IF NOT EXISTS imports (
    id INTEGER PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    filename TEXT NOT NULL,
    file_hash TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    balance_minor INTEGER,
    balance_date TEXT,
    UNIQUE (account_id, file_hash)
  );
  CREATE TABLE IF NOT EXISTS import_transactions (
    import_id INTEGER NOT NULL REFERENCES imports(id),
    transaction_id INTEGER NOT NULL REFERENCES transactions(id),
    PRIMARY KEY (import_id, transaction_id)
  );
  CREATE INDEX IF NOT EXISTS idx_import_tx ON import_transactions(transaction_id);
  CREATE TABLE IF NOT EXISTS categories (
    name TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    head TEXT NOT NULL,
    icon TEXT NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS budget_lines (
    month TEXT NOT NULL,
    category TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    PRIMARY KEY (month, category)
  );
  CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    target_minor INTEGER NOT NULL,
    target_date TEXT,
    account_id TEXT,
    saved_minor INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const NOT_LINKED = 'NOT EXISTS (SELECT 1 FROM transfer_links l WHERE l.out_tx_id = transactions.id OR l.in_tx_id = transactions.id)';

// Identical purchases on one day are real, so repeats get a counter rather than being dropped.
export function contentIds() {
  const seen = new Map();
  return (date, amountMinor, description) => {
    const key = `${date}|${amountMinor}|${fold(description)}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `h:${sha256Hex(`${key}|${n}`).slice(0, 32)}`;
  };
}

// db is anything with node:sqlite's shape: exec(), and prepare() returning get/all/run.
export function prepareDb(db) {
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  addMissingColumns(db);
  seedCategories(db);
  adoptEarlierImports(db);
  rekeyMerchants(db);
  return db;
}

// Bumped whenever merchantKey changes, so saved keys and rules are worked out again once.
const KEY_VERSION = '4';

// Brings description keys and rules up to the current merchantKey. Rules then reach every transaction
// they now match, except ones set by hand. Runs once per database (and again after an older backup).
function rekeyMerchants(db) {
  const done = db.prepare("SELECT value FROM settings WHERE key = 'keys.version'").get();
  if (done?.value === KEY_VERSION) return;
  inTransaction(db, () => {
    const setKey = db.prepare('UPDATE transactions SET desc_key = ? WHERE id = ?');
    for (const t of db.prepare('SELECT id, description, desc_key FROM transactions').all()) {
      const key = merchantKey(t.description);
      if (key !== t.desc_key) setKey.run(key, t.id);
    }
    const rules = db.prepare('SELECT pattern, category FROM rules').all();
    db.exec('DELETE FROM rules');
    const insert = db.prepare('INSERT OR REPLACE INTO rules (pattern, category) VALUES (?, ?)');
    for (const r of rules) insert.run(merchantKey(r.pattern), r.category);
    const apply = db.prepare(`UPDATE transactions SET category = ? WHERE desc_key = ? AND manual = 0 AND category != ? AND ${NOT_LINKED}`);
    for (const r of db.prepare('SELECT pattern, category FROM rules').all()) apply.run(r.category, r.pattern, r.category);
    db.prepare("INSERT INTO settings (key, value) VALUES ('keys.version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY_VERSION);
  });
}

// Columns added after a database was first made. A wallet's yearly growth is in basis points (550 = 5.5%).
const ADDED_COLUMNS = [
  ['accounts', 'growth_bp', 'INTEGER NOT NULL DEFAULT 0'],
  ['accounts', 'growth_kind', 'TEXT'],
  // What money moved into the wallet counts as in the budget: a category, 'none', or NULL for the
  // default (Savings for a savings wallet). See walletPurpose.
  ['accounts', 'purpose', 'TEXT'],
  // The month money put aside counts in, when it isn't the month of its date: a month's leftover
  // moved to savings after it ended still counts as that month's saving (see sweep.js).
  ['transactions', 'counts_in', 'TEXT'],
];
function addMissingColumns(db) {
  for (const [table, column, type] of ADDED_COLUMNS) {
    const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
    if (has) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    // Wallets from before purposes: a school account is for school fees, not savings.
    if (column === 'purpose') {
      const set = db.prepare('UPDATE accounts SET purpose = ? WHERE id = ?');
      for (const a of db.prepare('SELECT id, name FROM accounts').all()) {
        const purpose = guessPurpose(a.name);
        if (purpose) set.run(purpose, a.id);
      }
    }
  }
}

function seedCategories(db) {
  const insert = db.prepare('INSERT OR IGNORE INTO categories (name, kind, head, icon, builtin, sort) VALUES (?, ?, ?, ?, 1, ?)');
  CATEGORIES.forEach((name, i) => insert.run(name, ...CATEGORY_META[name], i));
}

// Transactions imported before files were tracked are grouped per account, so they can still be deleted.
function adoptEarlierImports(db) {
  const accounts = db.prepare(`
    SELECT DISTINCT a.id, a.balance_minor, a.balance_date
    FROM accounts a JOIN transactions t ON t.account_id = a.id
    WHERE a.source = 'csv' AND NOT EXISTS (SELECT 1 FROM import_transactions it WHERE it.transaction_id = t.id)
  `).all();
  inTransaction(db, () => {
    for (const a of accounts) {
      db.prepare(`
        INSERT OR IGNORE INTO imports (account_id, filename, file_hash, imported_at, balance_minor, balance_date)
        VALUES (?, 'Earlier imports', 'earlier', ?, ?, ?)
      `).run(a.id, new Date().toISOString(), a.balance_minor, a.balance_date);
      const { id } = db.prepare("SELECT id FROM imports WHERE account_id = ? AND file_hash = 'earlier'").get(a.id);
      db.prepare(`
        INSERT INTO import_transactions (import_id, transaction_id)
        SELECT ?, t.id FROM transactions t
        WHERE t.account_id = ? AND NOT EXISTS (SELECT 1 FROM import_transactions it WHERE it.transaction_id = t.id)
      `).run(id, a.id);
    }
  });
}

const openTransactions = new WeakMap();

// Safe to nest: an inner call joins the transaction already open.
export function inTransaction(db, fn) {
  const depth = openTransactions.get(db) ?? 0;
  if (depth) {
    openTransactions.set(db, depth + 1);
    try { return fn(); } finally { openTransactions.set(db, depth); }
  }
  db.exec('BEGIN');
  openTransactions.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    openTransactions.set(db, 0);
  }
}

function customRules(db) {
  return new Map(db.prepare('SELECT pattern, category FROM rules').all().map((r) => [r.pattern, r.category]));
}

// rows: { externalId, date, amountMinor, currency, description, details }. Returns how many were new.
export function insertTransactions(db, accountId, rows) {
  const rules = customRules(db);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO transactions
      (account_id, external_id, date, amount_minor, currency, description, details, desc_key, search_text, category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  return inTransaction(db, () => {
    let added = 0;
    for (const t of rows) {
      const { changes } = insert.run(
        accountId, t.externalId, t.date, t.amountMinor, t.currency, t.description, t.details ?? '',
        merchantKey(t.description), fold(`${t.description} ${t.details ?? ''}`), categorize(t, rules),
      );
      added += Number(changes);
    }
    return added;
  });
}

export function resetAll(db) {
  inTransaction(db, () => {
    for (const table of ['budget_lines', 'goals', 'import_transactions', 'transfer_rejections', 'transfer_links', 'transactions', 'imports', 'accounts', 'rules', 'bank_session', 'pending_auth']) {
      db.exec(`DELETE FROM ${table}`);
    }
  });
  db.exec("DELETE FROM categories WHERE builtin = 0");
  db.exec("DELETE FROM settings WHERE key NOT IN ('bank.applicationId', 'bank.redirectUrl', 'lock')");
  // Deleted rows otherwise linger in the database file until overwritten.
  db.exec('VACUUM');
}

export function countTransactions(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM transactions').get().n;
}

export function getAccounts(db) {
  return db.prepare('SELECT * FROM accounts ORDER BY source, name').all();
}

export function getSession(db) {
  return db.prepare('SELECT session_id, valid_until FROM bank_session WHERE id = 1').get() ?? null;
}

export function getCurrencies(db) {
  return db.prepare('SELECT DISTINCT currency FROM transactions ORDER BY currency').all().map((r) => r.currency);
}

export function latestMonth(db) {
  return db.prepare('SELECT substr(MAX(date), 1, 7) AS month FROM transactions').get()?.month ?? null;
}

export function previousMonths(month, count) {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

// ticked narrows the figures to those categories; leave it empty for all of them.
export function getSummary(db, month, currency, accountId = null, ticked = []) {
  const inCategories = (firstParam) => (ticked.length
    ? `AND category IN (${ticked.map((_, i) => `?${firstParam + i}`).join(', ')})`
    : '');
  // Pay that lands at the end of a month counts towards the next one (see payday.js).
  const counted = countedMonthSql(payday(db));
  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN amount_minor > 0 THEN amount_minor END), 0) AS income,
      COALESCE(-SUM(CASE WHEN amount_minor < 0 THEN amount_minor END), 0) AS spending
    FROM transactions
    WHERE ${counted} = ? AND currency = ? AND category NOT IN ${NOT_SPENDING_SQL} AND (?3 IS NULL OR account_id = ?3) ${inCategories(4)}
  `).get(month, currency, accountId, ...ticked);

  const categories = db.prepare(`
    SELECT category, -SUM(amount_minor) AS spent, COUNT(*) AS count
    FROM transactions
    WHERE substr(date, 1, 7) = ? AND currency = ? AND category NOT IN ${NOT_SPENDING_SQL} AND amount_minor < 0 AND (?3 IS NULL OR account_id = ?3) ${inCategories(4)}
    GROUP BY category ORDER BY spent DESC
  `).all(month, currency, accountId, ...ticked);

  const months = previousMonths(month, 12);
  const byMonth = new Map(db.prepare(`
    SELECT ${counted} AS month,
      COALESCE(SUM(CASE WHEN amount_minor > 0 THEN amount_minor END), 0) AS income,
      COALESCE(-SUM(CASE WHEN amount_minor < 0 THEN amount_minor END), 0) AS spending
    FROM transactions
    WHERE ${counted} BETWEEN ? AND ? AND currency = ? AND category NOT IN ${NOT_SPENDING_SQL} AND (?4 IS NULL OR account_id = ?4) ${inCategories(5)}
    GROUP BY 1
  `).all(months[0], month, currency, accountId, ...ticked).map((r) => [r.month, r]));

  return {
    month,
    currency,
    income: totals.income,
    spending: totals.spending,
    net: totals.income - totals.spending,
    categories,
    trend: months.map((m) => ({ month: m, income: byMonth.get(m)?.income ?? 0, spending: byMonth.get(m)?.spending ?? 0 })),
  };
}

export const TRANSACTION_SORTS = {
  newest: 't.date DESC, t.id DESC',
  oldest: 't.date ASC, t.id ASC',
  largest: 'ABS(t.amount_minor) DESC, t.date DESC, t.id DESC',
  smallest: 'ABS(t.amount_minor) ASC, t.date DESC, t.id DESC',
  // Matched transfers are shown titled "Transfer: ...", so they sort under T.
  name: "CASE WHEN l.id IS NULL THEN t.desc_key ELSE 'transfer' END ASC, t.date DESC, t.id DESC",
};

// A matched transfer is one row: the money-out side, carrying the details of the money-in side.
export function getTransactions(db, { month, currency, categories = [], accountId, q, descKey, sort = 'newest', limit = 500 }) {
  const where = ['NOT EXISTS (SELECT 1 FROM transfer_links arriving WHERE arriving.in_tx_id = t.id)'];
  const params = [];
  if (month) { where.push('substr(t.date, 1, 7) = ?'); params.push(month); }
  if (currency) { where.push('t.currency = ?'); params.push(currency); }
  if (categories.length) {
    where.push(`t.category IN (${categories.map(() => '?').join(', ')})`);
    params.push(...categories);
  }
  if (accountId) { where.push('(t.account_id = ? OR p.account_id = ?)'); params.push(accountId, accountId); }
  if (q) {
    const pattern = `%${fold(q).replace(/[\\%_]/g, '\\$&')}%`;
    where.push("(t.search_text LIKE ? ESCAPE '\\' OR p.search_text LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern);
  }
  if (descKey) { where.push('t.desc_key = ?'); params.push(descKey); }
  const partner = `
    LEFT JOIN transfer_links l ON l.out_tx_id = t.id
    LEFT JOIN transactions p ON p.id = l.in_tx_id
  `;
  const clause = `WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM transactions t ${partner} ${clause}`).get(...params).n;
  const rows = db.prepare(`
    SELECT t.id, t.date, t.amount_minor, t.currency, t.description, t.details, t.category, t.account_id, t.external_id, t.desc_key, a.name AS account,
      pa.name AS transfer_account, p.date AS transfer_date, p.description AS transfer_description
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    ${partner}
    LEFT JOIN accounts pa ON pa.id = p.account_id
    ${clause} ORDER BY ${TRANSACTION_SORTS[sort]} LIMIT ?
  `).all(...params, limit);
  return { total, rows };
}

export function setCategory(db, id, category) {
  const tx = db.prepare('SELECT desc_key FROM transactions WHERE id = ?').get(id);
  if (!tx) return null;
  db.prepare('UPDATE transactions SET category = ?, manual = 1 WHERE id = ?').run(category, id);
  const similar = tx.desc_key && tx.desc_key !== fold('(no description)')
    ? db.prepare(`SELECT COUNT(*) AS n FROM transactions WHERE desc_key = ? AND id != ? AND category != ? AND manual = 0 AND ${NOT_LINKED}`)
        .get(tx.desc_key, id, category).n
    : 0;
  return { similar };
}

// Applies this transaction's category to matching ones, and to future imports.
export function createRuleFrom(db, id) {
  const tx = db.prepare('SELECT desc_key, category FROM transactions WHERE id = ?').get(id);
  if (!tx) return null;
  return inTransaction(db, () => {
    db.prepare('INSERT INTO rules (pattern, category) VALUES (?, ?) ON CONFLICT(pattern) DO UPDATE SET category = excluded.category')
      .run(tx.desc_key, tx.category);
    const { changes } = db.prepare(`UPDATE transactions SET category = ? WHERE desc_key = ? AND manual = 0 AND category != ? AND ${NOT_LINKED}`)
      .run(tx.category, tx.desc_key, tx.category);
    return { updated: Number(changes) };
  });
}
