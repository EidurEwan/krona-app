// Pay that arrives at the end of a month is meant for the next one. Counted on the day it lands,
// one month would show two salaries and the next none, so the budget can't be followed. With a
// payday set, income from that day of the month on counts towards the following month instead.
// Only income does: spending, the transaction list and balances keep the real dates.

const KEY = 'budget.payday';
// Earlier than this is still the month's own pay, not next month's arriving early.
export const EARLIEST_PAYDAY = 20;
export const LATEST_PAYDAY = 28;

const readSetting = (db) => db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY)?.value ?? 'auto';

// What the person chose: 'auto' (the default), 'off', or a day of the month as a number.
export function getPaydaySetting(db) {
  const value = readSetting(db);
  if (value === 'auto' || value === 'off') return value;
  const day = Number(value);
  return Number.isInteger(day) ? day : 'auto';
}

export function setPaydaySetting(db, value) {
  const ok = value === 'auto' || value === 'off' || (Number.isInteger(value) && value >= EARLIEST_PAYDAY && value <= LATEST_PAYDAY);
  if (!ok) throw new Error(`Choose a day from the ${EARLIEST_PAYDAY}th to the ${LATEST_PAYDAY}th.`);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, String(value));
}

// Looks at the biggest income payment in each of the last six months that had income. If most of
// them came late in the month, that's the payday: the earliest of those late days. Null otherwise.
export function detectPayday(db) {
  const rows = db.prepare(`
    SELECT substr(date, 1, 7) AS month, CAST(substr(date, 9, 2) AS INTEGER) AS day, amount_minor AS amount
    FROM transactions
    WHERE amount_minor > 0 AND category IN (SELECT name FROM categories WHERE kind = 'income')
    ORDER BY date DESC
  `).all();
  const biggest = new Map();
  for (const r of rows) {
    if (!biggest.has(r.month)) {
      if (biggest.size === 6) break;
      biggest.set(r.month, r);
    } else if (r.amount > biggest.get(r.month).amount) biggest.set(r.month, r);
  }
  const pays = [...biggest.values()];
  if (pays.length < 3) return null; // Too little to go on.
  const late = pays.filter((p) => p.day >= EARLIEST_PAYDAY);
  if (late.length < Math.ceil(pays.length * 0.6)) return null;
  return Math.min(LATEST_PAYDAY, ...late.map((p) => p.day));
}

// The day from which income counts towards the next month, or null to count it where it lands.
export function payday(db) {
  const setting = getPaydaySetting(db);
  if (setting === 'off') return null;
  return setting === 'auto' ? detectPayday(db) : setting;
}

// The month a transaction counts in, as SQL. a is the table alias with a trailing dot, or ''.
// With no payday it's simply the month of its date.
export function countedMonthSql(day, a = '') {
  if (!day) return `substr(${a}date, 1, 7)`;
  return `(CASE WHEN ${a}amount_minor > 0 AND CAST(substr(${a}date, 9, 2) AS INTEGER) >= ${Math.round(day)}
    AND ${a}category IN (SELECT name FROM categories WHERE kind = 'income')
    THEN strftime('%Y-%m', ${a}date, 'start of month', '+1 month') ELSE substr(${a}date, 1, 7) END)`;
}

// The month money put aside counts in, as SQL. Savings made from the payday on come out of the pay
// that just landed, which counts towards the next month, so they do too (and so does money put in a
// wallet set aside for something, like school fees). a is as above.
// A month's leftover swept into savings counts in that month, whenever it moved (counts_in).
export function savedMonthSql(day, a = '') {
  if (!day) return `COALESCE(${a}counts_in, substr(${a}date, 1, 7))`;
  return `COALESCE(${a}counts_in, CASE WHEN CAST(substr(${a}date, 9, 2) AS INTEGER) >= ${Math.round(day)}
    THEN strftime('%Y-%m', ${a}date, 'start of month', '+1 month') ELSE substr(${a}date, 1, 7) END)`;
}
