import { DatabaseSync } from 'node:sqlite';
import { prepareDb } from '../src/core/db.js';

export const openDb = (path = ':memory:') => prepareDb(new DatabaseSync(path));
export const csv = (...rows) => Buffer.from(`Dagsetning;Texti;Upphæð\n${rows.join('\n')}\n`);
