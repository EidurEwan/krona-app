import { merchantName, NOT_EVERYDAY_SQL, NOT_SPENDING_SQL } from './categorize.js';
import { previousMonths } from './db.js';
import { countedMonthSql, payday } from './payday.js';
import { getBudgetView, savedByMonth } from './budget.js';
import { addDays, daysBetween, daysInMonth, lastDay, monthOf, monthProgress, shiftMonth, weekday } from './dates.js';
import { getWallets } from './wallets.js';

const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const mean = (values) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0);

export function monthlySeries(db, { end, count = 12, currency, accountId = null }) {
  const months = previousMonths(end, count);
  // Pay that lands at the end of a month counts towards the next one (see payday.js).
  const counted = countedMonthSql(payday(db));
  const rows = new Map(db.prepare(`
    SELECT ${counted} AS month,
      COALESCE(SUM(CASE WHEN amount_minor > 0 THEN amount_minor END), 0) AS income,
      COALESCE(-SUM(CASE WHEN amount_minor < 0 THEN amount_minor END), 0) AS spending,
      COALESCE(-SUM(CASE WHEN amount_minor < 0 AND category NOT IN ${NOT_EVERYDAY_SQL} THEN amount_minor END), 0) AS everyday
    FROM transactions
    WHERE ${counted} BETWEEN ?1 AND ?2 AND currency = ?3 AND category NOT IN ${NOT_SPENDING_SQL} AND (?4 IS NULL OR account_id = ?4)
    GROUP BY 1
  `).all(months[0], end, currency, accountId).map((r) => [r.month, r]));
  const saved = savedByMonth(db, months[0], end, currency);
  return months.map((month) => {
    const income = rows.get(month)?.income ?? 0;
    const spending = rows.get(month)?.spending ?? 0;
    return {
      month,
      income,
      spending,
      // Spending without school fees and the like: what the pace of a month is judged by.
      everyday: rows.get(month)?.everyday ?? 0,
      net: income - spending,
      saved: saved.get(month) ?? 0,
      savingsRate: income > 0 ? (income - spending) / income : null,
    };
  });
}

// Each category's spending for the month against its average over the six months before.
export function categoryTrends(db, { month, currency, accountId = null }) {
  const months = previousMonths(month, 7);
  const rows = db.prepare(`
    SELECT category, substr(date, 1, 7) AS month, -SUM(amount_minor) AS spent
    FROM transactions
    WHERE substr(date, 1, 7) BETWEEN ?1 AND ?2 AND currency = ?3 AND category NOT IN ${NOT_EVERYDAY_SQL}
      AND amount_minor < 0 AND (?4 IS NULL OR account_id = ?4)
    GROUP BY 1, 2
  `).all(months[0], month, currency, accountId);
  const byCategory = new Map();
  for (const r of rows) {
    if (!byCategory.has(r.category)) byCategory.set(r.category, new Map());
    byCategory.get(r.category).set(r.month, r.spent);
  }
  return [...byCategory].map(([category, values]) => {
    const series = months.map((m) => values.get(m) ?? 0);
    const current = series.at(-1);
    const average = mean(series.slice(0, -1));
    return { category, series, current, average, change: current - average, changePct: average > 0 ? (current - average) / average : null };
  }).sort((a, b) => b.current - a.current);
}

export function topMerchants(db, { end, months = 3, currency, accountId = null, limit = 8 }) {
  const first = shiftMonth(end, 1 - months);
  return db.prepare(`
    SELECT desc_key AS key, MIN(description) AS name, MIN(category) AS category, -SUM(amount_minor) AS total, COUNT(*) AS count
    FROM transactions
    WHERE substr(date, 1, 7) BETWEEN ?1 AND ?2 AND currency = ?3 AND category NOT IN ${NOT_EVERYDAY_SQL}
      AND amount_minor < 0 AND (?4 IS NULL OR account_id = ?4)
    GROUP BY desc_key ORDER BY total DESC LIMIT ?5
  `).all(first, end, currency, accountId, limit).map((m) => ({ ...m, name: merchantName(m.name), average: Math.round(m.total / m.count) }));
}

export function dailySpending(db, { month, currency, accountId = null }) {
  const days = new Array(daysInMonth(month)).fill(0);
  const rows = db.prepare(`
    SELECT CAST(substr(date, 9, 2) AS INTEGER) AS day, -SUM(amount_minor) AS spent
    FROM transactions
    WHERE substr(date, 1, 7) = ?1 AND currency = ?2 AND category NOT IN ${NOT_EVERYDAY_SQL} AND amount_minor < 0 AND (?3 IS NULL OR account_id = ?3)
    GROUP BY 1
  `).all(month, currency, accountId);
  for (const r of rows) days[r.day - 1] = r.spent;
  return days;
}

export function cumulative(days) {
  let total = 0;
  return days.map((d) => { total += d; return total; });
}

// Average spent on each weekday over the last 90 days, counting days with no spending.
export function weekdayProfile(db, { today, currency, accountId = null }) {
  const from = addDays(today, -89);
  const rows = db.prepare(`
    SELECT date, -SUM(amount_minor) AS spent FROM transactions
    WHERE date BETWEEN ?1 AND ?2 AND currency = ?3 AND category NOT IN ${NOT_EVERYDAY_SQL} AND amount_minor < 0 AND (?4 IS NULL OR account_id = ?4)
    GROUP BY date
  `).all(from, today, currency, accountId);
  const totals = new Array(7).fill(0);
  const counts = new Array(7).fill(0);
  for (let i = 0; i < 90; i++) counts[weekday(addDays(from, i))]++;
  for (const r of rows) totals[weekday(r.date)] += r.spent;
  return totals.map((t, i) => Math.round(t / counts[i]));
}

const CADENCES = [
  { name: 'Weekly', min: 6, max: 8, perYear: 52 },
  { name: 'Monthly', min: 26, max: 35, perYear: 12 },
  { name: 'Quarterly', min: 85, max: 97, perYear: 4 },
];

// Finds charges that repeat at a steady interval for a similar amount, such as rent or Spotify.
export function detectRecurring(db, { today, currency, accountId = null }) {
  const rows = db.prepare(`
    SELECT desc_key, description, category, date, -amount_minor AS amount FROM transactions
    WHERE date >= ?1 AND currency = ?2 AND amount_minor < 0 AND category NOT IN ${NOT_EVERYDAY_SQL} AND desc_key != '(no description)'
      AND (?3 IS NULL OR account_id = ?3)
    ORDER BY date
  `).all(addDays(today, -400), currency, accountId);
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.desc_key)) groups.set(r.desc_key, []);
    groups.get(r.desc_key).push(r);
  }
  const found = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    const gaps = list.slice(1).map((r, i) => daysBetween(list[i].date, r.date));
    const gap = median(gaps);
    const cadence = CADENCES.find((c) => gap >= c.min && gap <= c.max);
    if (!cadence) continue;
    if (gaps.filter((g) => Math.abs(g - gap) <= gap * 0.3).length / gaps.length < 0.75) continue;
    const amounts = list.map((r) => r.amount);
    const average = mean(amounts);
    const deviation = Math.sqrt(mean(amounts.map((a) => (a - average) ** 2)));
    if (deviation / average > 0.25) continue;
    const last = list.at(-1);
    if (daysBetween(last.date, today) > gap * 1.6) continue; // It has stopped.
    const previous = list.at(-2).amount;
    found.push({
      key,
      name: merchantName(last.description),
      category: last.category,
      cadence: cadence.name,
      amount: last.amount,
      average: Math.round(average),
      perYear: cadence.perYear,
      monthlyCost: Math.round((last.amount * cadence.perYear) / 12),
      yearlyCost: last.amount * cadence.perYear,
      lastDate: last.date,
      nextDate: addDays(last.date, Math.round(gap)),
      gap: Math.round(gap),
      count: list.length,
      priceChange: Math.abs(last.amount - previous) / previous >= 0.03 ? last.amount - previous : 0,
    });
  }
  return found.sort((a, b) => b.monthlyCost - a.monthlyCost);
}

// A charge is unusual when it's at least twice what that merchant normally charges.
export function unusualTransactions(db, { month, currency, accountId = null, limit = 5 }) {
  const rows = db.prepare(`
    SELECT id, desc_key, description, category, date, -amount_minor AS amount FROM transactions
    WHERE substr(date, 1, 7) <= ?1 AND currency = ?2 AND amount_minor < 0 AND category NOT IN ${NOT_EVERYDAY_SQL} AND (?3 IS NULL OR account_id = ?3)
  `).all(month, currency, accountId);
  const history = new Map();
  for (const r of rows) {
    if (monthOf(r.date) === month) continue;
    if (!history.has(r.desc_key)) history.set(r.desc_key, []);
    history.get(r.desc_key).push(r.amount);
  }
  const found = [];
  for (const r of rows) {
    if (monthOf(r.date) !== month) continue;
    const past = history.get(r.desc_key);
    if (!past || past.length < 3) continue;
    const typical = median(past);
    if (r.amount >= typical * 2 && r.amount - typical >= 100000) found.push({ ...r, description: merchantName(r.description), typical, ratio: r.amount / typical });
  }
  return found.sort((a, b) => (b.amount - b.typical) - (a.amount - a.typical)).slice(0, limit);
}

// Spent so far, plus repeating charges still due, plus the usual everyday rate for the days left.
export function forecastMonth(db, { month, today, currency, accountId = null }) {
  const progress = monthProgress(month, today);
  const series = monthlySeries(db, { end: month, count: 4, currency, accountId });
  const current = series.at(-1);
  const history = series.slice(0, -1).filter((m) => m.income || m.spending);
  const avgSpending = mean(history.map((m) => m.spending));
  const avgIncome = mean(history.map((m) => m.income));
  const recurring = detectRecurring(db, { today, currency, accountId });
  const fixedMonthly = recurring.reduce((s, r) => s + r.monthlyCost, 0);
  // The daily rate leaves out school fees and the like, so one big payment isn't spread over every day.
  const everydayPerDay = Math.max(0, mean(history.map((m) => m.everyday)) - fixedMonthly) / 30.44;

  const end = lastDay(month);
  const due = [];
  if (progress.left > 0) {
    const start = progress.day ? today : addDays(`${month}-01`, -1);
    for (const r of recurring) {
      // An overdue charge is assumed to land tomorrow.
      for (let next = r.nextDate <= start ? addDays(start, 1) : r.nextDate; next <= end; next = addDays(next, r.gap)) {
        due.push({ ...r, date: next });
      }
    }
  }
  const dueTotal = due.reduce((s, r) => s + r.amount, 0);
  const projectedSpending = Math.round(current.spending + dueTotal + everydayPerDay * progress.left);
  const projectedIncome = progress.left > 0 ? Math.max(current.income, Math.round(avgIncome)) : current.income;
  const balanceNow = getWallets(db)
    .filter((w) => w.currency === currency && w.balance !== null && (!accountId || w.id === accountId))
    .reduce((s, w) => s + w.balance, 0);
  return {
    progress,
    hasHistory: history.length > 0,
    spent: current.spending,
    income: current.income,
    due: due.sort((a, b) => (a.date < b.date ? -1 : 1)),
    dueTotal,
    everydayPerDay: Math.round(everydayPerDay),
    projectedSpending,
    projectedIncome,
    projectedNet: projectedIncome - projectedSpending,
    averageSpending: Math.round(avgSpending),
    balanceNow,
    balanceEnd: balanceNow + (projectedIncome - current.income) - (projectedSpending - current.spending),
  };
}

// Works backwards from today's balances. Wallets with no known balance can't be included.
export function netWorthHistory(db, { end, count = 12, currency }) {
  const wallets = getWallets(db).filter((w) => w.currency === currency && w.balance !== null);
  const total = wallets.reduce((s, w) => s + w.balance, 0);
  const ids = new Set(wallets.map((w) => w.id));
  const rows = db.prepare('SELECT account_id, substr(date, 1, 7) AS month, SUM(amount_minor) AS moved FROM transactions WHERE currency = ? GROUP BY 1, 2').all(currency)
    .filter((r) => ids.has(r.account_id));
  return previousMonths(end, count).map((month) => ({
    month,
    total: total - rows.filter((r) => r.month > month).reduce((s, r) => s + r.moved, 0),
  }));
}

export function keyFigures(db, { month, today, currency, accountId = null }) {
  const complete = monthlySeries(db, { end: shiftMonth(month, -1), count: 3, currency, accountId }).filter((m) => m.income || m.spending);
  const income = complete.reduce((s, m) => s + m.income, 0);
  const spending = complete.reduce((s, m) => s + m.spending, 0);
  const avgSpending = complete.length ? complete.reduce((s, m) => s + m.everyday, 0) / complete.length : 0;
  const recurring = detectRecurring(db, { today, currency, accountId });
  const fixed = recurring.reduce((s, r) => s + r.monthlyCost, 0);
  const balance = getWallets(db).filter((w) => w.currency === currency && w.balance !== null).reduce((s, w) => s + w.balance, 0);
  return {
    savingsRate: income > 0 ? (income - spending) / income : null,
    avgSpending: Math.round(avgSpending),
    perDay: Math.round(avgSpending / 30.44),
    runwayMonths: avgSpending > 0 ? balance / avgSpending : null,
    fixedShare: avgSpending > 0 ? Math.min(1, fixed / avgSpending) : null,
    fixedMonthly: fixed,
    recurringCount: recurring.length,
  };
}

// Plain-language findings for the month, most useful first. tone: good, warn or info.
export function findInsights(db, { month, today, currency, accountId = null }, money) {
  const out = [];
  const progress = monthProgress(month, today);
  const trends = categoryTrends(db, { month, currency, accountId }).filter((t) => t.average >= 500000 || t.current >= 500000);
  const rising = trends.filter((t) => t.changePct !== null && t.changePct >= 0.25).sort((a, b) => b.change - a.change)[0];
  const falling = progress.left === 0 && trends.filter((t) => t.changePct !== null && t.changePct <= -0.25).sort((a, b) => a.change - b.change)[0];
  if (rising) out.push({ tone: 'warn', icon: 'trending-up', text: `${rising.category} is ${Math.round(rising.changePct * 100)}% above your 6-month average, ${money(rising.change)} more than usual.` });
  if (falling) out.push({ tone: 'good', icon: 'trending-down', text: `${falling.category} came in ${Math.round(-falling.changePct * 100)}% below average, ${money(-falling.change)} less than usual.` });

  const series = monthlySeries(db, { end: month, count: 2, currency, accountId });
  const [previous, current] = series;
  if (progress.left === 0 && current.savingsRate !== null) {
    if (current.savingsRate < 0) out.push({ tone: 'warn', icon: 'alert-circle', text: `You spent ${money(-current.net)} more than you earned this month.` });
    else if (previous.savingsRate !== null && current.savingsRate > previous.savingsRate + 0.05) {
      out.push({ tone: 'good', icon: 'sparkles', text: `You kept ${Math.round(current.savingsRate * 100)}% of your income, up from ${Math.round(previous.savingsRate * 100)}% the month before.` });
    }
  }
  for (const r of detectRecurring(db, { today, currency, accountId }).filter((x) => x.priceChange > 0).slice(0, 2)) {
    out.push({ tone: 'warn', icon: 'pricetag', text: `${r.name} went up by ${money(r.priceChange)}, about ${money(r.priceChange * r.perYear)} a year.` });
  }
  for (const u of unusualTransactions(db, { month, currency, accountId, limit: 2 })) {
    out.push({ tone: 'info', icon: 'eye', text: `${u.description} charged ${money(u.amount)} on the ${Number(u.date.slice(8, 10))}, when about ${money(u.typical)} is usual` });
  }
  return out;
}

// What can go on everyday spending each day for the rest of the month: the month's income, less what's
// put aside (savings, school fees and the like), less everyday spending so far, less repeating bills still
// due, shared over the days left. Income is what's planned, or what came in if that's more.
export function safeToSpend(db, { month, today, currency }) {
  const view = getBudgetView(db, month, currency, today);
  const days = view.progress.left;
  const income = Math.max(view.plannedIncome, view.actualIncome);
  const due = days > 0 ? forecastMonth(db, { month, today, currency }).dueTotal : 0;
  const left = income - view.setAside - view.everydayActual - due;
  return { income, setAside: view.setAside, spent: view.everydayActual, due, left, days, perDay: days > 0 ? Math.max(0, Math.round(left / days)) : 0 };
}

// Each category's spending for the month against what's usual at the same point of it, and the usual
// running total day by day. "Usual" is the average of up to six months before. A month still under way
// is held against the same days of those months, so it isn't judged by whole ones. School fees and the
// like are left out, and so is a first month that began part-way through. Null until two months are in.
export function usualSpending(db, { month, today, currency, accountId = null }) {
  const progress = monthProgress(month, today);
  const first = db.prepare('SELECT MIN(date) AS date FROM transactions WHERE currency = ?1 AND (?2 IS NULL OR account_id = ?2)').get(currency, accountId)?.date;
  if (!first || progress.day === 0) return null;
  const from = Number(first.slice(8, 10)) <= 3 ? monthOf(first) : shiftMonth(monthOf(first), 1);
  const before = previousMonths(shiftMonth(month, -1), 6).filter((m) => m >= from);
  if (before.length < 2) return null;
  const byNow = progress.left > 0 ? progress.day : 31; // Whole months, however long, once this one is over.
  const rows = db.prepare(`
    SELECT category, substr(date, 1, 7) = ?2 AS current, -SUM(amount_minor) AS spent
    FROM transactions
    WHERE substr(date, 1, 7) BETWEEN ?1 AND ?2 AND currency = ?3 AND category NOT IN ${NOT_EVERYDAY_SQL}
      AND amount_minor < 0 AND (?4 IS NULL OR account_id = ?4) AND CAST(substr(date, 9, 2) AS INTEGER) <= ?5
    GROUP BY 1, 2
  `).all(before[0], month, currency, accountId, byNow);
  const categories = new Map();
  for (const r of rows) {
    const line = categories.get(r.category) ?? { spent: 0, usual: 0 };
    if (r.current) line.spent = r.spent;
    else line.usual = Math.round(r.spent / before.length);
    categories.set(r.category, line);
  }
  const running = before.map((m) => cumulative(dailySpending(db, { month: m, currency, accountId })));
  // A shorter month stays at its total; the last day takes in whatever a longer one has left.
  const byDay = Array.from({ length: progress.total }, (_, i) => (
    Math.round(mean(running.map((days) => (i === progress.total - 1 ? days.at(-1) : days[Math.min(i, days.length - 1)]))))
  ));
  return { categories, byDay, months: before.length };
}

// What was bought on one day, biggest first.
export function spendingOn(db, { date, currency, accountId = null }) {
  return db.prepare(`
    SELECT id, desc_key AS key, description, -amount_minor AS amount FROM transactions
    WHERE date = ?1 AND currency = ?2 AND amount_minor < 0 AND category NOT IN ${NOT_EVERYDAY_SQL} AND (?3 IS NULL OR account_id = ?3)
    ORDER BY amount DESC, id
  `).all(date, currency, accountId).map((r) => ({ ...r, name: merchantName(r.description) }));
}

// The month's days for the calendar: what went out on each, the daily average once repeating bills are
// taken off, how many days nothing was spent, and the amount from which a day counts as a heavy one.
export function dayPattern(db, { month, today, currency, accountId = null }) {
  const args = { currency, accountId };
  const days = dailySpending(db, { month, ...args });
  const passed = monthProgress(month, today).day;
  const bills = new Set(detectRecurring(db, { today, ...args }).map((r) => r.key));
  let everyday = 0;
  for (let i = 0; i < passed; i++) {
    if (!days[i]) continue;
    for (const r of spendingOn(db, { date: `${month}-${String(i + 1).padStart(2, '0')}`, ...args })) if (!bills.has(r.key)) everyday += r.amount;
  }
  // Taken from this month and the last, and rounded, so that rent doesn't leave every other day pale.
  const spending = [...dailySpending(db, { month: shiftMonth(month, -1), ...args }), ...days.slice(0, passed)].filter((v) => v > 0).sort((a, b) => a - b);
  const high = spending[Math.floor((spending.length - 1) * 0.85)] ?? 0;
  const power = 10 ** Math.floor(Math.log10(high || 1));
  const heavy = [1, 2, 3, 5, 10].map((n) => n * power).find((n) => n >= high) ?? power;
  return { days, passed, perDay: passed ? Math.round(everyday / passed) : 0, quiet: days.slice(0, passed).filter((v) => v === 0).length, heavy };
}
