// Copies the desktop Krona database into a backup file the phone can restore from (Tools > Backup & data).
// Usage: node scripts/export-desktop.mjs [path/to/finance.db] [path/to/output.json]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(import.meta.dirname, '..', '..');
const from = process.argv[2] ?? resolve(ROOT, 'data', 'finance.db');
const to = process.argv[3] ?? resolve(ROOT, 'data', 'krona-backup.json');
const TABLES = ['accounts', 'transactions', 'rules', 'transfer_links', 'transfer_rejections', 'imports', 'import_transactions'];

const db = new DatabaseSync(from, { readOnly: true });
const tables = {};
for (const table of TABLES) tables[table] = db.prepare(`SELECT * FROM ${table}`).all();
writeFileSync(to, JSON.stringify({ app: 'krona', version: 1, tables }));
console.log(`Wrote ${tables.transactions.length} transactions from ${tables.accounts.length} accounts to ${to}`);
console.log('This file holds your bank data unencrypted. Move it to your phone privately, and delete it after restoring.');
