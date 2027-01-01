import { inTransaction, prepareDb, resetAll } from './db.js';
import { guessKind } from './sync.js';

const TABLES = ['accounts', 'transactions', 'rules', 'bank_session', 'transfer_links', 'transfer_rejections', 'imports', 'import_transactions', 'categories', 'budget_lines', 'goals', 'settings'];

export function exportBackup(db) {
  const tables = {};
  for (const table of TABLES) tables[table] = db.prepare(`SELECT * FROM ${table}`).all();
  return { app: 'krona', version: 1, tables };
}

// Replaces everything with the backup. A backup from the desktop app lacks the newer columns and tables, which is fine.
export function restoreBackup(db, backup) {
  if (backup?.app !== 'krona' || !backup.tables?.accounts) throw new Error("That file isn't a Krona backup.");
  resetAll(db);
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    inTransaction(db, () => {
      for (const table of TABLES) {
        const rows = backup.tables[table] ?? [];
        if (!rows.length) continue;
        const known = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
        const columns = Object.keys(rows[0]).filter((c) => known.has(c));
        const insert = db.prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
        for (const row of rows) insert.run(...columns.map((c) => row[c] ?? null));
      }
      if (!backup.tables.accounts.some((a) => 'kind' in a)) {
        const setKind = db.prepare('UPDATE accounts SET kind = ? WHERE id = ?');
        for (const a of backup.tables.accounts) setKind.run(guessKind(a.name), a.id);
      }
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
  prepareDb(db);
  return { transactions: backup.tables.transactions?.length ?? 0, accounts: backup.tables.accounts.length };
}

export function transactionsCsv(db) {
  const rows = db.prepare(`
    SELECT t.date, a.name AS account, t.description, t.details, t.category, t.amount_minor, t.currency
    FROM transactions t JOIN accounts a ON a.id = t.account_id ORDER BY t.date DESC, t.id DESC
  `).all();
  const quote = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const lines = rows.map((r) => [r.date, quote(r.account), quote(r.description), quote(r.details), quote(r.category), (r.amount_minor / 100).toFixed(2), r.currency].join(';'));
  return ['Date;Account;Description;Details;Category;Amount;Currency', ...lines].join('\n');
}
