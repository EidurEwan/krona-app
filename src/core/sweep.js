// The month-end sweep: once a month is over, offer to move what's left of it into savings.
// With a payday set, a month is over on payday; without one, on the 1st. The offer stays up
// until it's taken or turned down, or until the 10th, whichever comes first.
import { getBudgetView } from './budget.js';
import { SAVINGS_CATEGORY, walletPurpose } from './categorize.js';
import { inTransaction } from './db.js';
import { monthOf, shiftMonth } from './dates.js';
import { payday } from './payday.js';
import { getSaveInto } from './savings.js';
import { addTransfer, getSetting, getWallets, setSetting } from './wallets.js';

const LAST_DAY_TO_OFFER = 10;
const key = (month) => `sweep.${month}`;
// Whole thousands of krónur (or tens of other currencies): a round sum is easier to move by hand.
const roundDown = (minor, currency) => {
  const step = currency === 'ISK' ? 100000 : 1000;
  return Math.floor(minor / step) * step;
};

// The month whose leftover can be swept today, or null.
export function sweepMonth(db, today) {
  const day = Number(today.slice(8, 10));
  const pay = payday(db);
  if (pay && day >= pay) return monthOf(today);
  if (day <= LAST_DAY_TO_OFFER) return shiftMonth(monthOf(today), -1);
  return null;
}

// What to offer: the month, the amount, and which wallets it goes between. Null if there's nothing to offer.
// byHand: both wallets are kept by hand, so Krona records the move itself. Otherwise you move the
// money in your bank app (Krona only reads your bank) and Krona spots it on the next sync.
export function sweepOffer(db, { today, currency }) {
  const month = sweepMonth(db, today);
  if (!month || getSetting(db, key(month))) return null;
  const wallets = getWallets(db).filter((w) => w.currency === currency);
  const into = wallets.find((w) => w.id === getSaveInto(db, currency));
  if (!into || walletPurpose(into) !== SAVINGS_CATEGORY) return null;
  const from = wallets
    .filter((w) => w.id !== into.id && w.kind === 'spending' && w.balance !== null)
    .sort((a, b) => b.balance - a.balance)[0];
  if (!from) return null;
  const view = getBudgetView(db, month, currency, today);
  if (!view.actualIncome) return null;
  // Already-saved money and set-asides are counted in the month's expenses, so this is what's truly left.
  const amount = Math.min(roundDown(view.actualIncome - view.actualExpenses, currency), roundDown(from.balance, currency));
  if (amount <= 0) return null;
  return {
    month,
    amount,
    fromId: from.id,
    fromName: from.name,
    intoId: into.id,
    intoName: into.name,
    byHand: from.source === 'manual' && into.source === 'manual',
  };
}

// Marks a transfer, and the other side of it, as counting in month.
function countIn(db, txId, month) {
  const link = db.prepare('SELECT out_tx_id, in_tx_id FROM transfer_links WHERE out_tx_id = ? OR in_tx_id = ?').get(txId, txId);
  const ids = link ? [link.out_tx_id, link.in_tx_id] : [txId];
  const set = db.prepare('UPDATE transactions SET counts_in = ? WHERE id = ?');
  for (const id of ids) set.run(month, id);
}

// Takes the offer. Wallets kept by hand get the transfer recorded now; bank wallets wait for it to sync in.
export function takeSweep(db, offer, today) {
  inTransaction(db, () => {
    if (offer.byHand) {
      const outId = addTransfer(db, { fromId: offer.fromId, toId: offer.intoId, date: today, amountMinor: offer.amount, description: 'Leftover to savings' });
      countIn(db, outId, offer.month);
      setSetting(db, key(offer.month), 'done');
    } else {
      setSetting(db, key(offer.month), JSON.stringify({ waiting: true, amount: offer.amount, intoId: offer.intoId, since: today }));
    }
  });
}

export const skipSweep = (db, month) => setSetting(db, key(month), 'skip');

// After a sync: finds a leftover you moved in your bank app (the same amount, into the savings wallet,
// on or after the day you said you'd move it) and counts it in the month it was left over from.
export function claimSweeps(db) {
  let claimed = 0;
  for (const { key: name, value } of db.prepare("SELECT key, value FROM settings WHERE key LIKE 'sweep.%' AND value LIKE '{%'").all()) {
    let wait;
    try { wait = JSON.parse(value); } catch { continue; }
    const tx = db.prepare(`SELECT id FROM transactions WHERE account_id = ? AND amount_minor = ? AND date >= ? AND counts_in IS NULL
      ORDER BY date LIMIT 1`).get(wait.intoId, wait.amount, wait.since);
    if (!tx) continue;
    const month = name.slice('sweep.'.length);
    countIn(db, tx.id, month);
    setSetting(db, name, 'done');
    claimed++;
  }
  return claimed;
}
