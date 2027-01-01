import { EXCLUDED_FROM_TOTALS } from './categorize.js';
import { inTransaction } from './db.js';

const MAX_DAYS_APART = 3;

// A merchant, income or hand-picked category is evidence of a real expense, so those are never matched.
const eligible = (t) => `(${t}.category = '${EXCLUDED_FROM_TOTALS}' OR (${t}.category = 'Uncategorized' AND ${t}.manual = 0))`;

// Pairs money leaving one account with the same amount arriving in another. Returns how many pairs were linked.
export function detectTransfers(db) {
  const candidates = db.prepare(`
    SELECT o.id AS outId, i.id AS inId, o.account_id AS outAccount, i.account_id AS inAccount,
      o.category AS outCategory, i.category AS inCategory,
      CAST(ABS(julianday(o.date) - julianday(i.date)) AS INTEGER) AS days
    FROM transactions o
    JOIN transactions i
      ON i.amount_minor = -o.amount_minor AND i.currency = o.currency AND i.account_id != o.account_id
      AND ABS(julianday(i.date) - julianday(o.date)) <= ?
    WHERE o.amount_minor < 0 AND ${eligible('o')} AND ${eligible('i')}
      AND NOT EXISTS (SELECT 1 FROM transfer_links l WHERE l.out_tx_id = o.id OR l.in_tx_id = o.id OR l.out_tx_id = i.id OR l.in_tx_id = i.id)
      AND NOT EXISTS (SELECT 1 FROM transfer_rejections r WHERE r.out_tx_id = o.id AND r.in_tx_id = i.id)
    ORDER BY days, o.id, i.id
  `).all(MAX_DAYS_APART);

  const taken = new Set();
  const pairs = [];
  for (const c of candidates) {
    if (taken.has(`o${c.outId}`) || taken.has(`i${c.inId}`)) continue;
    // Equally close matches in different accounts can't be told apart, so leave those for the user.
    const ambiguous = candidates.some((other) => other.days === c.days && (
      (other.outId === c.outId && other.inAccount !== c.inAccount && !taken.has(`i${other.inId}`))
      || (other.inId === c.inId && other.outAccount !== c.outAccount && !taken.has(`o${other.outId}`))
    ));
    taken.add(`o${c.outId}`);
    taken.add(`i${c.inId}`);
    if (!ambiguous) pairs.push(c);
  }

  const link = db.prepare(`
    INSERT INTO transfer_links (out_tx_id, in_tx_id, out_prev_category, in_prev_category) VALUES (?, ?, ?, ?)
  `);
  const mark = db.prepare('UPDATE transactions SET category = ? WHERE id IN (?, ?)');
  inTransaction(db, () => {
    for (const p of pairs) {
      link.run(p.outId, p.inId, p.outCategory, p.inCategory);
      mark.run(EXCLUDED_FROM_TOTALS, p.outId, p.inId);
    }
  });
  return pairs.length;
}

// Deletes transactions and any trace of them. A surviving transfer partner goes back to how it was, free to match again.
// Run this inside a database transaction.
export function forgetTransactions(db, ids) {
  const findLink = db.prepare('SELECT * FROM transfer_links WHERE out_tx_id = ? OR in_tx_id = ?');
  const deleteLink = db.prepare('DELETE FROM transfer_links WHERE id = ?');
  const restore = db.prepare('UPDATE transactions SET category = ? WHERE id = ? AND manual = 0');
  const deleteRejections = db.prepare('DELETE FROM transfer_rejections WHERE out_tx_id = ? OR in_tx_id = ?');
  const deleteFromImports = db.prepare('DELETE FROM import_transactions WHERE transaction_id = ?');
  const deleteTransaction = db.prepare('DELETE FROM transactions WHERE id = ?');
  for (const id of ids) {
    const link = findLink.get(id, id);
    if (link) {
      deleteLink.run(link.id);
      if (link.out_tx_id === id) restore.run(link.in_prev_category, link.in_tx_id);
      else restore.run(link.out_prev_category, link.out_tx_id);
    }
    deleteRejections.run(id, id);
    deleteFromImports.run(id);
    deleteTransaction.run(id);
  }
}

// Undoes a link and remembers the pair as "not a transfer". Run this inside a database transaction.
export function unlinkTransfer(db, id) {
  const link = db.prepare('SELECT * FROM transfer_links WHERE out_tx_id = ? OR in_tx_id = ?').get(id, id);
  if (!link) return false;
  db.prepare('DELETE FROM transfer_links WHERE id = ?').run(link.id);
  db.prepare('INSERT OR IGNORE INTO transfer_rejections (out_tx_id, in_tx_id) VALUES (?, ?)').run(link.out_tx_id, link.in_tx_id);

  const restore = db.prepare('UPDATE transactions SET category = ?, manual = 0 WHERE id = ?');
  const previous = (category) => (category === EXCLUDED_FROM_TOTALS ? 'Uncategorized' : category);
  for (const [txId, category] of [[link.out_tx_id, link.out_prev_category], [link.in_tx_id, link.in_prev_category]]) {
    // The other side keeps a category the user picked by hand.
    const isManual = db.prepare('SELECT manual FROM transactions WHERE id = ?').get(txId).manual;
    if (txId === id || !isManual) restore.run(previous(category), txId);
  }
  return true;
}
