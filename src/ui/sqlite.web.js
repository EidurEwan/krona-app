import initSqlJs from 'sql.js/dist/sql-asm.js';
import { prepareDb } from '../core/db.js';

// Browser preview only, for checking screens: an in-memory database that starts empty on each reload.
let SQL;
export const dbLoader = async () => { SQL = await initSqlJs(); };

function wrap(db) {
  const query = (sql, params, one) => {
    const statement = db.prepare(sql);
    try {
      statement.bind(params);
      const rows = [];
      while (statement.step()) {
        rows.push(statement.getAsObject());
        if (one) break;
      }
      return rows;
    } finally {
      statement.free();
    }
  };
  return {
    exec: (sql) => db.run(sql),
    prepare: (sql) => ({
      get: (...params) => query(sql, params, true)[0],
      all: (...params) => query(sql, params),
      run: (...params) => {
        query(sql, params);
        return { changes: db.getRowsModified(), lastInsertRowid: 0 };
      },
    }),
  };
}

export const openAppDb = () => prepareDb(wrap(new SQL.Database()));
