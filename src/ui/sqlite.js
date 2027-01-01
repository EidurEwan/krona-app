import { openDatabaseSync } from 'expo-sqlite';
import { prepareDb } from '../core/db.js';

// Gives expo-sqlite the same shape as node:sqlite, so the core runs unchanged here and under Node's tests.
function wrap(db) {
  return {
    exec: (sql) => db.execSync(sql),
    prepare: (sql) => ({
      get: (...params) => db.getFirstSync(sql, params) ?? undefined,
      all: (...params) => db.getAllSync(sql, params),
      run: (...params) => {
        const { changes, lastInsertRowId } = db.runSync(sql, params);
        return { changes, lastInsertRowid: lastInsertRowId };
      },
    }),
  };
}

// The browser preview has to load its SQLite first. Phones don't.
export const dbLoader = null;

export function openAppDb() {
  const native = openDatabaseSync('krona.db');
  native.execSync('PRAGMA journal_mode = WAL;');
  return prepareDb(wrap(native));
}
