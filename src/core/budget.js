import { EXCLUDED_FROM_TOTALS, GROUPS, purposeSql, SAVINGS_CATEGORY, SCHOOL_CATEGORY } from './categorize.js';
import { inTransaction } from './db.js';
import { monthProgress } from './dates.js';
import { countedMonthSql, payday, savedMonthSql } from './payday.js';
import { getCategories, netWorth, walletBalance } from './wallets.js';

// A few days of spending say too little about the rest of the month.
const MIN_DAYS_FOR_PACE = 7;

// A plan carries forward: a month without its own lines uses the latest earlier plan.
export function planMonth(db, month) {
  return db.prepare('SELECT MAX(month) AS m FROM budget_lines WHERE month <= ?').get(month)?.m ?? null;
}

export function getPlan(db, month) {
  const from = planMonth(db, month);
  if (!from) return new Map();
  return new Map(db.prepare('SELECT category, amount_minor FROM budget_lines WHERE month = ?').all(from).map((r) => [r.category, r.amount_minor]));
}

// Changing an inherited plan gives this month its own copy, leaving earlier months as they were.
export function setPlanLine(db, month, category, amountMinor) {
  if (!Number.isFinite(amountMinor) || amountMinor < 0) throw new Error('Enter an amount.');
  inTransaction(db, () => {
    const from = planMonth(db, month);
    if (from && from !== month) {
      db.prepare('INSERT INTO budget_lines (month, category, amount_minor) SELECT ?, category, amount_minor FROM budget_lines WHERE month = ?').run(month, from);
    }
    db.prepare(`INSERT INTO budget_lines (month, category, amount_minor) VALUES (?, ?, ?)
      ON CONFLICT(month, category) DO UPDATE SET amount_minor = excluded.amount_minor`).run(month, category, amountMinor);
  });
}

// Money moved into a wallet set aside for something counts towards that line of the budget: into a
// savings wallet it's saved, into a school-fees wallet it's school fees. Moving it back out takes it off
// again. Moves between two wallets with the same purpose don't count, and nor do moves from a wallet
// that isn't in Krona unless the money lands in one of yours.
// Returns Map month -> Map purpose -> amount, in minor units.
export function setAsideByMonth(db, firstMonth, lastMonth, currency) {
  // Set aside from the payday on, it counts with the pay it came from (see payday.js).
  const month = savedMonthSql(payday(db), 't.');
  const rows = db.prepare(`
    SELECT ${month} AS month, ${purposeSql('a')} AS purpose, SUM(t.amount_minor) AS amount
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE ${month} BETWEEN ? AND ? AND t.currency = ? AND t.category = '${EXCLUDED_FROM_TOTALS}'
      AND ${purposeSql('a')} IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM transfer_links l
        JOIN transactions p ON p.id = CASE WHEN l.out_tx_id = t.id THEN l.in_tx_id ELSE l.out_tx_id END
        JOIN accounts pa ON pa.id = p.account_id
        WHERE (l.out_tx_id = t.id OR l.in_tx_id = t.id) AND ${purposeSql('pa')} = ${purposeSql('a')}
      )
    GROUP BY 1, 2
  `).all(firstMonth, lastMonth, currency);
  const byMonth = new Map();
  for (const r of rows) {
    if (!byMonth.has(r.month)) byMonth.set(r.month, new Map());
    byMonth.get(r.month).set(r.purpose, r.amount);
  }
  return byMonth;
}

// Saved each month: what went into savings wallets, plus anything categorised as Savings.
export function savedByMonth(db, firstMonth, lastMonth, currency) {
  const month = savedMonthSql(payday(db));
  const saved = new Map(db.prepare(`
    SELECT ${month} AS month, -SUM(amount_minor) AS saved FROM transactions
    WHERE ${month} BETWEEN ? AND ? AND currency = ? AND category = '${SAVINGS_CATEGORY}'
    GROUP BY 1
  `).all(firstMonth, lastMonth, currency).map((r) => [r.month, r.saved]));
  for (const [month, purposes] of setAsideByMonth(db, firstMonth, lastMonth, currency)) {
    const amount = purposes.get(SAVINGS_CATEGORY);
    if (amount) saved.set(month, (saved.get(month) ?? 0) + amount);
  }
  return saved;
}

// What the month's money put aside comes to: saved, plus what went into wallets kept for something else,
// like school fees. covered is spending paid from those wallets for their own purpose (the fee itself),
// which was already counted when the money went in. names lists what it was set aside for.
export function setAsideInMonth(db, month, currency) {
  const purposes = setAsideByMonth(db, month, month, currency).get(month) ?? new Map();
  const saved = savedByMonth(db, month, month, currency).get(month) ?? 0;
  const amounts = new Map([...purposes].filter(([name]) => name !== SAVINGS_CATEGORY));
  if (saved) amounts.set(SAVINGS_CATEGORY, saved);
  const covered = db.prepare(`
    SELECT COALESCE(-SUM(t.amount_minor), 0) AS covered
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE substr(t.date, 1, 7) = ? AND t.currency = ? AND t.amount_minor < 0
      AND t.category != '${SAVINGS_CATEGORY}' AND t.category = ${purposeSql('a')}
  `).get(month, currency).covered;
  const total = [...amounts.values()].reduce((sum, v) => sum + v, 0);
  return { total, covered, names: [...amounts].filter(([, v]) => v > 0).map(([name]) => name) };
}

export function getBudgetView(db, month, currency, today) {
  const plan = getPlan(db, month);
  const categories = getCategories(db).filter((c) => c.kind !== 'transfer');
  // Paying school fees from the school-fees wallet was already counted when the money went in,
  // so spending in a wallet's own purpose is left out here.
  const net = new Map(db.prepare(`
    SELECT t.category, SUM(t.amount_minor) AS net, SUM(CASE WHEN t.amount_minor > 0 THEN t.amount_minor ELSE 0 END) AS credits, MIN(t.amount_minor) AS biggest
    FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE ${countedMonthSql(payday(db), 't.')} = ? AND t.currency = ? AND t.category != ?
      AND NOT (t.category != '${SAVINGS_CATEGORY}' AND t.category = COALESCE(${purposeSql('a')}, ''))
    GROUP BY t.category
  `).all(month, currency, EXCLUDED_FROM_TOTALS).map((r) => [r.category, r]));
  const saved = savedByMonth(db, month, month, currency).get(month) ?? 0;
  const setAside = setAsideByMonth(db, month, month, currency).get(month) ?? new Map();

  const lines = categories.map((c) => {
    const row = net.get(c.name);
    const planned = plan.get(c.name) ?? 0;
    let actual;
    if (c.kind === 'income') actual = row?.credits ?? 0;
    else if (c.name === SAVINGS_CATEGORY) actual = saved;
    // Refunds come off what the category has used; money set aside for it adds to it.
    else actual = Math.max(0, -(row?.net ?? 0) + (setAside.get(c.name) ?? 0));
    return { ...c, planned, actual, remaining: planned - actual, biggest: Math.min(actual, Math.max(0, -(row?.biggest ?? 0))) };
  });
  const income = lines.filter((l) => l.kind === 'income');
  const expense = lines.filter((l) => l.kind === 'expense');

  const groups = GROUPS.map((name, slot) => {
    const items = expense.filter((l) => l.head === name);
    return {
      name,
      slot,
      lines: items,
      planned: items.reduce((s, l) => s + l.planned, 0),
      actual: items.reduce((s, l) => s + l.actual, 0),
    };
  }).filter((g) => g.lines.length);

  const plannedIncome = income.reduce((s, l) => s + l.planned, 0);
  const actualIncome = income.reduce((s, l) => s + l.actual, 0);
  const plannedExpenses = expense.reduce((s, l) => s + l.planned, 0);
  const actualExpenses = expense.reduce((s, l) => s + l.actual, 0);
  const progress = monthProgress(month, today);

  // Everyday spending: everything but money put aside (savings, school fees, whatever a wallet is kept
  // for). Budget used, what's safe to spend a day and the pace warnings are worked out from it alone.
  const aside = new Set([SAVINGS_CATEGORY, SCHOOL_CATEGORY, ...db.prepare("SELECT DISTINCT purpose FROM accounts WHERE purpose IS NOT NULL AND purpose != 'none'").all().map((r) => r.purpose)]);
  const everyday = expense.filter((l) => !aside.has(l.name));
  // The biggest charge counts once, so one rent payment isn't read as a daily habit.
  const pace = everyday.filter((l) => l.planned > 0).map((l) => ({
    ...l,
    projected: progress.day ? Math.round(l.biggest + ((l.actual - l.biggest) * progress.total) / progress.day) : 0,
  }));
  const from = planMonth(db, month);

  return {
    month,
    hasPlan: plan.size > 0,
    inherited: from && from !== month ? from : null,
    income,
    groups,
    plannedIncome,
    actualIncome,
    plannedExpenses,
    actualExpenses,
    // Money put aside this month, by line: the larger of what's planned and what's gone in.
    setAside: expense.filter((l) => aside.has(l.name)).reduce((s, l) => s + Math.max(l.planned, l.actual), 0),
    everydayPlanned: everyday.reduce((s, l) => s + l.planned, 0),
    everydayActual: everyday.reduce((s, l) => s + l.actual, 0),
    leftToBudget: plannedIncome - plannedExpenses,
    leftToSpend: (plannedIncome || actualIncome) - actualExpenses,
    progress,
    overBudget: everyday.filter((l) => l.planned > 0 && l.actual > l.planned).sort((a, b) => a.remaining - b.remaining),
    unplanned: everyday.filter((l) => l.planned === 0 && l.actual > 0).sort((a, b) => b.actual - a.actual),
    atRisk: pace
      .filter((l) => l.actual <= l.planned && l.projected > l.planned * 1.1 && progress.left > 0 && progress.day >= MIN_DAYS_FOR_PACE)
      .sort((a, b) => (b.projected - b.planned) - (a.projected - a.planned)),
    netWorth: netWorth(db, currency),
    // The day from which pay counts towards the next month, or null (see payday.js).
    payday: payday(db),
  };
}

export function getGoals(db, currency) {
  // The average saved over the latest 6 months that have any transactions.
  const months = db.prepare('SELECT DISTINCT substr(date, 1, 7) AS month FROM transactions WHERE currency = ? ORDER BY 1 DESC LIMIT 6')
    .all(currency).map((r) => r.month);
  const saved = months.length ? savedByMonth(db, months.at(-1), months[0], currency) : new Map();
  const avgSaved = months.length ? months.reduce((s, m) => s + (saved.get(m) ?? 0), 0) / months.length : 0;
  return db.prepare('SELECT * FROM goals ORDER BY id').all().map((g) => {
    const wallet = g.account_id ? db.prepare('SELECT * FROM accounts WHERE id = ?').get(g.account_id) : null;
    const saved = (wallet && walletBalance(db, wallet)) ?? g.saved_minor;
    return {
      ...g,
      saved,
      walletName: wallet?.name ?? null,
      left: Math.max(0, g.target_minor - saved),
      pct: Math.min(1, Math.max(0, saved / g.target_minor)),
      avgSaved,
    };
  });
}

// Whole months until the target date, at least 1. Null when there's no date.
export function monthsUntil(targetDate, today) {
  if (!targetDate) return null;
  const [y1, m1] = today.split('-').map(Number);
  const [y2, m2] = targetDate.split('-').map(Number);
  return Math.max(1, (y2 - y1) * 12 + (m2 - m1));
}

export function saveGoal(db, { id, name, targetMinor, targetDate, accountId, savedMinor = 0 }) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('Name the goal.');
  if (!(targetMinor > 0)) throw new Error('Enter a target amount.');
  if (id) {
    db.prepare('UPDATE goals SET name = ?, target_minor = ?, target_date = ?, account_id = ?, saved_minor = ? WHERE id = ?')
      .run(clean, targetMinor, targetDate ?? null, accountId ?? null, savedMinor, id);
  } else {
    db.prepare('INSERT INTO goals (name, target_minor, target_date, account_id, saved_minor) VALUES (?, ?, ?, ?, ?)')
      .run(clean, targetMinor, targetDate ?? null, accountId ?? null, savedMinor);
  }
}

export const deleteGoal = (db, id) => db.prepare('DELETE FROM goals WHERE id = ?').run(id);
