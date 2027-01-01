import { categoryTrends, detectRecurring, monthlySeries } from './analytics.js';
import { getGoals, getPlan } from './budget.js';
import { merchantName, NOT_EVERYDAY_SQL, SAVINGS_CATEGORY, walletPurpose } from './categorize.js';
import { monthOf, shiftMonth } from './dates.js';
import { getSetting, getWallets, setSetting } from './wallets.js';

// Spending people can usually change. Rent, bills and school fees are left out on purpose.
const FLEXIBLE = new Set(['Groceries', 'Eating out', 'Shopping', 'Entertainment', 'Transport', 'Travel', 'Health']);
const CANCELLABLE = new Set(['Subscriptions', 'Entertainment', 'Health']);
// Bills you can't drop but can usually get cheaper by switching provider. A quarter off is a fair guess.
const SWITCHABLE = new Set(['Phone & internet', 'Utilities']);
const SWITCH_SAVING = 0.25;
// Treats, not essentials: the only places a frequent small charge counts as a habit.
const HABITS = new Set(['Eating out', 'Shopping', 'Entertainment']);
const mean = (values) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0);

// The last month that has finished: suggestions shouldn't judge a month that's half over.
const fullMonth = (today) => shiftMonth(monthOf(today), -1);

// Concrete things to cut, each with what it saves in a year. Biggest first.
// Kinds: 'subscription' (cancel it), 'switch' (find a cheaper provider), 'price' (it went up),
// 'category' (running above its usual), 'habit' (small, often). Amounts are in minor units.
export function waysToSave(db, { today, currency, accountId = null }) {
  const month = fullMonth(today);
  const found = [];

  for (const r of detectRecurring(db, { today, currency, accountId })) {
    if (CANCELLABLE.has(r.category)) {
      found.push({
        id: `sub:${r.key}`,
        key: r.key,
        name: r.name,
        cadence: r.cadence,
        kind: 'subscription',
        title: `Cancel ${r.name}`,
        amount: r.amount,
        rise: r.priceChange,
        yearly: r.yearlyCost,
        category: r.category,
      });
    } else if (r.priceChange > 0) {
      found.push({
        id: `price:${r.key}`,
        key: r.key,
        name: r.name,
        cadence: r.cadence,
        kind: 'price',
        title: `${r.name} went up`,
        rise: r.priceChange,
        amount: r.amount,
        yearly: r.priceChange * r.perYear,
        category: r.category,
      });
    } else if (SWITCHABLE.has(r.category)) {
      found.push({
        id: `switch:${r.key}`,
        key: r.key,
        name: r.name,
        cadence: r.cadence,
        kind: 'switch',
        title: `Shop around for ${r.name}`,
        amount: r.amount,
        yearly: Math.round(r.yearlyCost * SWITCH_SAVING),
        category: r.category,
      });
    }
  }

  // Compare the last 3 full months with the 4 before them, so one big month doesn't count 12 times.
  for (const t of categoryTrends(db, { month, currency, accountId })) {
    if (!FLEXIBLE.has(t.category)) continue;
    const recent = mean(t.series.slice(-3));
    const usual = mean(t.series.slice(0, -3));
    if (!(usual > 0) || recent - usual < usual * 0.1) continue;
    found.push({
      id: `cat:${t.category}`,
      kind: 'category',
      title: `Bring ${t.category} back to usual`,
      category: t.category,
      recent: Math.round(recent),
      usual: Math.round(usual),
      changePct: (recent - usual) / usual,
      yearly: Math.round((recent - usual) * 12),
    });
  }

  // Small charges that come back again and again. Halving them is the suggestion.
  const first = shiftMonth(month, -2);
  const series = monthlySeries(db, { end: month, count: 3, currency, accountId });
  const small = Math.max(1, mean(series.map((m) => m.spending)) * 0.02);
  const habits = db.prepare(`
    SELECT desc_key AS key, MIN(description) AS name, MIN(category) AS category, -SUM(amount_minor) AS total, COUNT(*) AS count
    FROM transactions
    WHERE substr(date, 1, 7) BETWEEN ?1 AND ?2 AND currency = ?3 AND category NOT IN ${NOT_EVERYDAY_SQL}
      AND amount_minor < 0 AND -amount_minor <= ?4 AND (?5 IS NULL OR account_id = ?5)
    GROUP BY desc_key HAVING COUNT(*) >= 6 ORDER BY total DESC LIMIT 12
  `).all(first, month, currency, small, accountId);
  const recurringKeys = new Set(found.map((f) => f.key));
  for (const h of habits) {
    if (!HABITS.has(h.category) || recurringKeys.has(h.key)) continue;
    found.push({
      id: `habit:${h.key}`,
      key: h.key,
      kind: 'habit',
      title: `Halve ${merchantName(h.name)}`,
      name: merchantName(h.name),
      perMonth: Math.round(h.count / 3),
      each: Math.round(h.total / h.count),
      category: h.category,
      yearly: Math.round(((h.total / 3) * 12) / 2),
    });
  }

  return found
    .filter((f) => f.yearly > 0)
    .map((f) => ({ ...f, monthly: Math.round(f.yearly / 12) }))
    .sort((a, b) => b.yearly - a.yearly);
}

// Which suggestions the person has taken on. Stored by id, so they survive new data.
export function getPicked(db) {
  try { return new Set(JSON.parse(getSetting(db, 'save.picked', '[]'))); } catch { return new Set(); }
}
export function setPicked(db, ids) {
  setSetting(db, 'save.picked', JSON.stringify([...ids]));
}

// The wallet new savings go into. Defaults to the biggest savings wallet, so growth counts from day one.
export function getSaveInto(db, currency) {
  const wallets = getWallets(db).filter((w) => w.currency === currency && w.balance !== null);
  const chosen = getSetting(db, 'save.into');
  if (chosen === 'none') return null;
  if (wallets.some((w) => w.id === chosen)) return chosen;
  return wallets.filter((w) => w.kind === 'savings').sort((a, b) => b.balance - a.balance)[0]?.id ?? null;
}
export const setSaveInto = (db, id) => setSetting(db, 'save.into', id ?? 'none');

// A yearly rate as a monthly one. Banks quote interest as a yearly rate paid out monthly, so a twelfth of
// it each month (5,5% a year earns a little over 5,6% once it compounds). Investment returns are quoted as
// what a year adds up to, so for them it's the monthly rate that compounds to the yearly one.
const monthlyRate = (bp, kind) => (kind === 'market' ? (1 + bp / 10000) ** (1 / 12) - 1 : bp / 10000 / 12);

// Months until steady saving into a growing pot reaches a sum. Null if it never would (within 100 years).
function monthsToReach(target, monthly, rate) {
  if (target <= 0) return 0;
  let pot = 0;
  for (let m = 1; m <= 1200; m++) {
    pot = pot * (1 + rate) + monthly;
    if (pot >= target) return m;
  }
  return null;
}

// Where your savings are heading, month by month: as planned, and with the cuts you picked.
// The pace is what this month's budget plan puts into Savings, and it goes into the wallet picked
// for new savings. The savings wallets (and that one) are what's forecast, each growing at its own rate.
export function savingForecast(db, { today, currency, accountId = null, months = 24, extraMonthly = 0 }) {
  const history = monthlySeries(db, { end: fullMonth(today), count: 6, currency, accountId })
    .filter((m) => m.income > 0 || m.spending > 0);
  const planned = getPlan(db, monthOf(today)).get(SAVINGS_CATEGORY) ?? 0;
  const all = getWallets(db).filter((w) => w.currency === currency && w.balance !== null);
  const into = getSaveInto(db, currency);
  // Savings wallets, the one new savings go into, and any wallet earning interest or returns (a bank
  // savings account can come in as an everyday wallet), unless it's kept for something else, like school fees.
  const keptForOther = (w) => w.purpose && w.purpose !== 'none' && w.purpose !== SAVINGS_CATEGORY;
  const wallets = accountId
    ? all.filter((w) => w.id === accountId)
    : all.filter((w) => walletPurpose(w) === SAVINGS_CATEGORY || w.id === into || (w.growth_bp > 0 && !keptForOther(w)));
  // One wallet on its own only gets new savings if it's where they go.
  const getsSavings = !accountId || accountId === into;
  const pace = getsSavings ? planned : 0;
  const extra = getsSavings ? extraMonthly : 0;
  const start = wallets.reduce((sum, w) => sum + w.balance, 0);

  // One future, month by month. A wallet with no rate just holds its money.
  // empty: as if every wallet started at nothing, to show what the new savings alone come to.
  const run = (monthly, empty = false) => {
    const pots = wallets.map((w) => ({ id: w.id, balance: empty ? 0 : w.balance, rate: monthlyRate(w.growth_bp ?? 0, w.growth_kind) }));
    let loose = 0; // Savings with no wallet to go into.
    const totals = [empty ? 0 : start];
    for (let i = 1; i <= months; i++) {
      for (const pot of pots) pot.balance *= 1 + pot.rate;
      const target = pots.find((p) => p.id === into);
      if (target) target.balance += monthly;
      else loose += monthly;
      totals.push(Math.round(pots.reduce((sum, p) => sum + p.balance, loose)));
    }
    return totals;
  };
  const baseline = run(pace);
  const withCuts = run(pace + extra);
  const fresh = { baseline: run(pace, true), withCuts: run(pace + extra, true) };
  const points = baseline.map((b, i) => ({
    month: shiftMonth(monthOf(today), i),
    baseline: b,
    withCuts: withCuts[i],
    // The same, from an empty account: only the new savings and their own interest.
    freshBaseline: fresh.baseline[i],
    freshWithCuts: fresh.withCuts[i],
  }));
  const growth = (totals, monthly, from = start) => totals.at(-1) - from - monthly * months;

  // Goals are funded one after another, soonest target date first, so they never share the same money.
  // Each one's months count everything before it too, growing at the rate of the wallet savings go into.
  const intoWallet = wallets.find((w) => w.id === into);
  const rate = monthlyRate(intoWallet?.growth_bp ?? 0, intoWallet?.growth_kind);
  let queued = 0;
  const goals = accountId ? [] : getGoals(db, currency)
    .filter((g) => g.left > 0)
    .sort((a, b) => (a.target_date ?? '9999').localeCompare(b.target_date ?? '9999') || a.id - b.id)
    .map((g) => {
      queued += g.left;
      return { id: g.id, name: g.name, left: g.left, targetDate: g.target_date, baseline: monthsToReach(queued, pace, rate), withCuts: monthsToReach(queued, pace + extraMonthly, rate) };
    });
  return {
    start,
    pace,
    planned: planned > 0,
    extraMonthly,
    months: history.length,
    points,
    goals,
    into,
    growing: wallets.filter((w) => w.growth_bp > 0).map((w) => ({ id: w.id, name: w.name, rateBp: w.growth_bp, kind: w.growth_kind })),
    growth: { baseline: growth(baseline, pace), withCuts: growth(withCuts, pace + extra) },
    // Interest on the new savings alone, as if the account started empty.
    freshGrowth: { baseline: growth(fresh.baseline, pace, 0), withCuts: growth(fresh.withCuts, pace + extra, 0) },
    inAYear: { baseline: pace * 12, withCuts: (pace + extra) * 12 },
  };
}
