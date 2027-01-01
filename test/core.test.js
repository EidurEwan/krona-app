import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import {
  categoryTrends, dailySpending, dayPattern, detectRecurring, forecastMonth, keyFigures, safeToSpend, monthlySeries, netWorthHistory, spendingOn, topMerchants, unusualTransactions, usualSpending, weekdayProfile,
} from '../src/core/analytics.js';
import { exportBackup, restoreBackup, transactionsCsv } from '../src/core/backup.js';
import { getBudgetView, getGoals, getPlan, monthsUntil, saveGoal, setPlanLine, setAsideInMonth } from '../src/core/budget.js';
import { loanPayment, savingsGrowth } from '../src/core/calculators.js';
import { parseStatement } from '../src/core/csv.js';
import { getPicked, getSaveInto, savingForecast, setPicked, setSaveInto, waysToSave } from '../src/core/savings.js';
import { countTransactions, createRuleFrom, getSummary, getTransactions, prepareDb, resetAll, setCategory } from '../src/core/db.js';
import { merchantKey, splitMerchant } from '../src/core/categorize.js';
import { detectPayday, payday, setPaydaySetting } from '../src/core/payday.js';
import { loadDemoData } from '../src/core/demo.js';
import { consentState, syncDue } from '../src/core/autosync.js';
import { claimSweeps, skipSweep, sweepMonth, sweepOffer, takeSweep } from '../src/core/sweep.js';
import { EnableBanking, makeJwt } from '../src/core/enablebanking.js';
import { sha256Hex, signRs256 } from '../src/core/hash.js';
import { completeAuth, importCsv, syncBank } from '../src/core/sync.js';
import {
  addCategory, addTransaction, addTransfer, createWallet, deleteCategory, deleteEnteredTransaction, getWallets, netWorth, setWalletBalance, setWalletGrowth, setWalletPurpose, updateEnteredTransaction,
} from '../src/core/wallets.js';
import { startFake } from '../../dev/fake-enablebanking.js';
import { csv, openDb } from './helpers.js';

const ROOT = resolve(import.meta.dirname, '..', '..');
const TODAY = '2026-11-20';

test('sha256 matches Node, for short, long and non-ASCII input', () => {
  for (const text of ['', 'abc', 'Bónus þæð €', 'x'.repeat(1000)]) {
    assert.equal(sha256Hex(text), createHash('sha256').update(text).digest('hex'));
  }
  const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
  assert.equal(sha256Hex(bytes), createHash('sha256').update(bytes).digest('hex'));
});

test('RS256 signatures verify, for both key formats', () => {
  for (const type of ['pkcs8', 'pkcs1']) {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type, format: 'pem' },
    });
    assert.ok(verify('RSA-SHA256', Buffer.from('hello'), publicKey, Buffer.from(signRs256('hello', privateKey))));
    const [head, claims, sig] = makeJwt('app-1', privateKey).split('.');
    assert.ok(verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(sig, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(head, 'base64url')).kid, 'app-1');
  }
  assert.throws(() => signRs256('x', 'not a key'), /private key/);
});

test('statements decode as UTF-8 and as Windows-1252', () => {
  const utf8 = parseStatement(Buffer.from('Dagsetning;Texti;Upphæð\n01.10.2026;BÓNUS þæð;-5.000\n'));
  assert.equal(utf8.transactions[0].description, 'BÓNUS þæð');
  const latin = parseStatement(Buffer.from('Dagsetning;Texti;Upphæð\n01.10.2026;BÓNUS þæð €;-5.000\n', 'latin1').map((b) => (b === 0xac ? 0x80 : b)));
  assert.equal(latin.transactions[0].amountMinor, -500000);
  assert.ok(latin.transactions[0].description.startsWith('BÓNUS þæð'));
});

test('the sample statements import with the same results as the web app', () => {
  const db = openDb();
  const first = importCsv(db, readFileSync(resolve(ROOT, 'sample/sample-statement.csv')), 'Checking', 'a.csv');
  const second = importCsv(db, readFileSync(resolve(ROOT, 'sample/sample-savings.csv')), 'Savings', 'b.csv');
  assert.ok(first.added > 50);
  assert.ok(second.transfers > 0);
  assert.equal(getWallets(db).find((w) => w.name === 'Savings').kind, 'savings');
  assert.equal(getWallets(db).find((w) => w.name === 'Checking').kind, 'spending');
  assert.equal(importCsv(db, readFileSync(resolve(ROOT, 'sample/sample-statement.csv')), 'Checking', 'a.csv').added, 0);
});

test('the bank flow works against the fake Enable Banking server', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const fake = await startFake({ publicKey });
  try {
    const db = openDb();
    const bank = new EnableBanking({ applicationId: 'app', privateKey, apiBase: fake.url, redirectUrl: 'https://example.com/callback/' });
    const url = await bank.startAuth('krona-mobile-state');
    assert.equal(new URL(url).searchParams.get('code'), 'fake-code');
    assert.ok((await completeAuth(db, bank, 'fake-code')) > 0);
    const sync = await syncBank(db, bank);
    assert.deepEqual(sync.errors, []);
    assert.ok(sync.added >= 4);
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE category = 'Groceries'").get().n >= 1);
  } finally {
    fake.server.closeAllConnections();
    fake.server.close();
  }
});

test('it syncs by itself when due, and warns before bank access runs out', () => {
  const db = openDb();
  const now = new Date('2026-11-20T12:00:00Z');
  assert.equal(consentState(null, now), null);
  assert.equal(syncDue(db, null, now), false);
  const session = { session_id: 's', valid_until: '2026-11-25T12:00:00Z' };
  assert.deepEqual(consentState(session, now), { expired: false, daysLeft: 5, soon: true });
  assert.deepEqual(consentState({ valid_until: '2027-01-30T00:00:00Z' }, now).soon, false);
  assert.equal(consentState({ valid_until: '2026-11-19T00:00:00Z' }, now).expired, true);
  // No bank accounts yet: nothing to sync.
  assert.equal(syncDue(db, session, now), false);
  db.prepare("INSERT INTO accounts (id, uid, source, name, currency) VALUES ('b1', 'u1', 'bank', 'Main', 'ISK')").run();
  assert.equal(syncDue(db, session, now), true); // Never synced.
  db.prepare("UPDATE accounts SET last_synced_at = '2026-11-20T11:50:00Z'").run();
  assert.equal(syncDue(db, session, now), false); // Ten minutes ago.
  db.prepare("UPDATE accounts SET last_synced_at = '2026-11-20T11:00:00Z'").run();
  assert.equal(syncDue(db, session, now), true);
  assert.equal(syncDue(db, { valid_until: '2026-11-19T00:00:00Z' }, now), false); // Access has ended.
});

test('once a month is over, what is left of it can be swept into savings', () => {
  const db = openDb();
  const main = createWallet(db, { name: 'Main', balanceMinor: 0 });
  const save = createWallet(db, { name: 'Rainy day', kind: 'savings' });
  addTransaction(db, { accountId: main, date: '2026-10-01', amountMinor: 500000_00, description: 'Laun', category: 'Income' });
  addTransaction(db, { accountId: main, date: '2026-10-08', amountMinor: -310000_00, description: 'Leiga', category: 'Housing' });
  addTransfer(db, { fromId: main, toId: save, date: '2026-10-02', amountMinor: 50000_00 });
  setPaydaySetting(db, 'off');

  assert.equal(sweepMonth(db, '2026-11-05'), '2026-10');
  assert.equal(sweepMonth(db, '2026-11-15'), null);
  assert.equal(sweepOffer(db, { today: '2026-11-15', currency: 'ISK' }), null);
  const offer = sweepOffer(db, { today: '2026-11-05', currency: 'ISK' });
  // 500.000 in, 310.000 spent, 50.000 already saved: 140.000 left, in round thousands.
  assert.deepEqual(offer, { month: '2026-10', amount: 140000_00, fromId: main, fromName: 'Main', intoId: save, intoName: 'Rainy day', byHand: true });

  takeSweep(db, offer, '2026-11-05');
  const savedIn = (month) => getBudgetView(db, month, 'ISK', '2026-11-05').groups.find((g) => g.name === 'Savings').actual;
  assert.equal(savedIn('2026-10'), 190000_00); // Counted as October's saving...
  assert.equal(savedIn('2026-11'), 0); // ...not November's.
  assert.equal(sweepOffer(db, { today: '2026-11-05', currency: 'ISK' }), null);

  // With a payday, the month is over on payday.
  setPaydaySetting(db, 25);
  assert.equal(sweepMonth(db, '2026-11-26'), '2026-11');
  assert.equal(sweepMonth(db, '2026-11-20'), null);
  skipSweep(db, '2026-11');
  assert.equal(sweepOffer(db, { today: '2026-11-26', currency: 'ISK' }), null);
});

test('a leftover moved in the bank app is found on the next sync', () => {
  const db = openDb();
  const main = createWallet(db, { name: 'Main', balanceMinor: 0 });
  const save = createWallet(db, { name: 'Rainy day', kind: 'savings' });
  addTransaction(db, { accountId: main, date: '2026-10-01', amountMinor: 300000_00, description: 'Laun', category: 'Income' });
  db.prepare("UPDATE accounts SET source = 'bank'").run();
  setPaydaySetting(db, 'off');
  const offer = sweepOffer(db, { today: '2026-11-03', currency: 'ISK' });
  assert.equal(offer.byHand, false);
  takeSweep(db, offer, '2026-11-03');
  assert.equal(sweepOffer(db, { today: '2026-11-03', currency: 'ISK' }), null); // Waiting, not offered again.
  assert.equal(claimSweeps(db), 0); // Not in yet.
  addTransaction(db, { accountId: save, date: '2026-11-04', amountMinor: 1000_00, description: 'Other', category: 'Transfers' });
  addTransaction(db, { accountId: save, date: '2026-11-04', amountMinor: offer.amount, description: 'Millifærsla', category: 'Transfers' });
  assert.equal(claimSweeps(db), 1);
  assert.equal(db.prepare('SELECT counts_in FROM transactions WHERE account_id = ? AND amount_minor = ?').get(save, offer.amount).counts_in, '2026-10');
  assert.equal(getBudgetView(db, '2026-10', 'ISK', '2026-11-05').groups.find((g) => g.name === 'Savings').actual, offer.amount);
  assert.equal(claimSweeps(db), 0);
});

test('wallet balances follow entries, and setting a balance holds', () => {
  const db = openDb();
  const cash = createWallet(db, { name: 'Cash', balanceMinor: 100000 });
  addTransaction(db, { accountId: cash, date: TODAY, amountMinor: -30000, description: 'Kaffi', category: 'Eating out' });
  assert.equal(getWallets(db)[0].balance, 70000);
  setWalletBalance(db, cash, 50000, TODAY);
  assert.equal(getWallets(db)[0].balance, 50000);
  addTransaction(db, { accountId: cash, date: TODAY, amountMinor: -1000, description: 'Kaffi', category: 'Eating out' });
  assert.equal(getWallets(db)[0].balance, 49000);
  assert.throws(() => createWallet(db, { name: 'cash' }), /already/);
});

test('a statement balance only moves with entries made after it', () => {
  const db = openDb();
  importCsv(db, Buffer.from('Dagsetning;Texti;Upphæð;Staða\n05.10.2026;A;-1.000;9.000\n'), 'Checking');
  const id = getWallets(db)[0].id;
  assert.equal(getWallets(db)[0].balance, 900000);
  addTransaction(db, { accountId: id, date: '2026-10-01', amountMinor: -50000, description: 'Older', category: 'Shopping' });
  assert.equal(getWallets(db)[0].balance, 900000);
  addTransaction(db, { accountId: id, date: '2026-10-06', amountMinor: -50000, description: 'Newer', category: 'Shopping' });
  assert.equal(getWallets(db)[0].balance, 850000);
  importCsv(db, Buffer.from('Dagsetning;Texti;Upphæð\n05.10.2026;A;-1.000\n'), 'No balance');
  const unknown = getWallets(db).find((w) => w.name === 'No balance');
  assert.equal(unknown.balance, null);
  assert.equal(netWorth(db, 'ISK').total, 850000);
  setWalletBalance(db, unknown.id, 200000, TODAY);
  assert.equal(netWorth(db, 'ISK').total, 1050000);
});

test('entered transfers stay out of totals, count as saved, and delete together', () => {
  const db = openDb();
  const main = createWallet(db, { name: 'Main', balanceMinor: 1000000 });
  const save = createWallet(db, { name: 'Rainy day', kind: 'savings' });
  const other = createWallet(db, { name: 'Other savings', kind: 'savings' });
  const id = addTransfer(db, { fromId: main, toId: save, date: '2026-11-03', amountMinor: 200000 });
  addTransfer(db, { fromId: save, toId: other, date: '2026-11-04', amountMinor: 50000 });
  const summary = getSummary(db, '2026-11', 'ISK');
  assert.deepEqual([summary.income, summary.spending], [0, 0]);
  assert.equal(getBudgetView(db, '2026-11', 'ISK', TODAY).groups.find((g) => g.name === 'Savings').actual, 200000);
  assert.equal(netWorth(db, 'ISK').total, 1000000);
  assert.throws(() => addTransfer(db, { fromId: main, toId: main, date: TODAY, amountMinor: 1 }), /different/);

  deleteEnteredTransaction(db, id);
  assert.equal(getBudgetView(db, '2026-11', 'ISK', TODAY).groups.find((g) => g.name === 'Savings').actual, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transfer_links').get().n, 1);
});

test('imported transactions cannot be edited or deleted by hand', () => {
  const db = openDb();
  importCsv(db, csv('01.10.2026;BÓNUS;-5.000'), 'Checking');
  const { rows: [tx] } = getTransactions(db, {});
  assert.throws(() => deleteEnteredTransaction(db, tx.id), /entered/);
  assert.throws(() => updateEnteredTransaction(db, tx.id, { date: TODAY, amountMinor: -1, category: 'Shopping', accountId: tx.account_id }), /entered/);
});

test('editing an entered transaction moves it and keeps it searchable', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'W' });
  const id = addTransaction(db, { accountId: w, date: '2026-10-01', amountMinor: -1000, description: 'Old', category: 'Shopping' });
  updateEnteredTransaction(db, id, { date: '2026-11-01', amountMinor: -2000, description: 'Þvottur', category: 'Housing', accountId: w });
  const { rows } = getTransactions(db, { month: '2026-11', q: 'thvottur' });
  assert.deepEqual([rows.length, rows[0].category, rows[0].amount_minor], [1, 'Housing', -2000]);
});

test('a plan carries forward, and editing an inherited month copies it', () => {
  const db = openDb();
  setPlanLine(db, '2026-09', 'Groceries', 100);
  setPlanLine(db, '2026-09', 'Income', 500);
  assert.equal(getPlan(db, '2026-08').size, 0);
  assert.equal(getPlan(db, '2026-11').get('Groceries'), 100);
  const inherited = getBudgetView(db, '2026-11', 'ISK', TODAY);
  assert.equal(inherited.inherited, '2026-09');
  assert.equal(inherited.leftToBudget, 400);

  setPlanLine(db, '2026-11', 'Groceries', 300);
  assert.equal(getPlan(db, '2026-11').get('Groceries'), 300);
  assert.equal(getPlan(db, '2026-11').get('Income'), 500);
  assert.equal(getPlan(db, '2026-10').get('Groceries'), 100);
  assert.equal(getPlan(db, '2026-12').get('Groceries'), 300);
});

test('the budget compares plan with actuals, nets refunds and paces the month', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'W' });
  setPlanLine(db, '2026-11', 'Groceries', 100000);
  setPlanLine(db, '2026-11', 'Shopping', 40000);
  setPlanLine(db, '2026-11', 'Income', 500000);
  addTransaction(db, { accountId: w, date: '2026-11-01', amountMinor: 500000, description: 'Laun', category: 'Income' });
  addTransaction(db, { accountId: w, date: '2026-11-02', amountMinor: -90000, description: 'Bónus', category: 'Groceries' });
  addTransaction(db, { accountId: w, date: '2026-11-03', amountMinor: -60000, description: 'Zara', category: 'Shopping' });
  addTransaction(db, { accountId: w, date: '2026-11-04', amountMinor: 5000, description: 'Refund', category: 'Shopping' });
  addTransaction(db, { accountId: w, date: '2026-11-05', amountMinor: -7000, description: 'Bíó', category: 'Entertainment' });

  const view = getBudgetView(db, '2026-11', 'ISK', TODAY);
  const line = (name) => view.groups.flatMap((g) => g.lines).find((l) => l.name === name);
  assert.equal(line('Shopping').actual, 55000);
  assert.deepEqual(view.overBudget.map((l) => l.name), ['Shopping']);
  assert.deepEqual(view.unplanned.map((l) => l.name), ['Entertainment']);
  assert.equal(view.actualIncome, 500000);
  assert.equal(view.leftToSpend, 500000 - 152000);
  // Safe to spend: income, less what's put aside, less everyday spending, over the days left.
  const safe = safeToSpend(db, { month: '2026-11', today: TODAY, currency: 'ISK' });
  assert.deepEqual([safe.income, safe.setAside, safe.spent, safe.due, safe.days], [500000, 0, 152000, 0, 10]);
  assert.equal(safe.perDay, Math.round((500000 - 152000) / 10));
  // Savings and school fees come off first, planned or put in, whichever is more.
  setPlanLine(db, '2026-11', 'Savings', 100000);
  setPlanLine(db, '2026-11', 'School fees', 50000);
  addTransaction(db, { accountId: w, date: '2026-11-06', amountMinor: -120000, description: 'Sparnaður', category: 'Savings' });
  const after = safeToSpend(db, { month: '2026-11', today: TODAY, currency: 'ISK' });
  assert.equal(after.setAside, 120000 + 50000);
  assert.equal(after.spent, 152000); // Not counted as spending as well.
  assert.equal(after.perDay, Math.round((500000 - 170000 - 152000) / 10));
  assert.equal(view.progress.left, 10);
});

test('a one-sided Savings transaction is saving, not spending', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'W' });
  addTransaction(db, { accountId: w, date: '2026-11-01', amountMinor: -40000, description: 'Séreign', category: 'Savings' });
  assert.equal(getSummary(db, '2026-11', 'ISK').spending, 0);
  assert.equal(monthlySeries(db, { end: '2026-11', count: 1, currency: 'ISK' })[0].saved, 40000);
});

test('goals follow a linked wallet or a typed amount', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'Trip', kind: 'savings', balanceMinor: 25000 });
  saveGoal(db, { name: 'Linked', targetMinor: 100000, accountId: w });
  saveGoal(db, { name: 'Typed', targetMinor: 100000, savedMinor: 80000, targetDate: '2027-02-01' });
  const [linked, typed] = getGoals(db, 'ISK');
  assert.deepEqual([linked.saved, linked.pct, linked.walletName], [25000, 0.25, 'Trip']);
  assert.deepEqual([typed.saved, typed.left], [80000, 20000]);
  assert.equal(monthsUntil(typed.target_date, TODAY), 3);
  assert.throws(() => saveGoal(db, { name: '', targetMinor: 1 }), /Name/);
});

function recurringDb() {
  const db = openDb();
  const w = createWallet(db, { name: 'W' });
  for (let m = 1; m <= 10; m++) {
    const month = `2026-${String(m).padStart(2, '0')}`;
    addTransaction(db, { accountId: w, date: `${month}-08`, amountMinor: m >= 9 ? -179000 : -159000, description: 'Spotify', category: 'Subscriptions' });
    addTransaction(db, { accountId: w, date: `${month}-01`, amountMinor: 50000000, description: 'Laun', category: 'Income' });
    // Irregular in amount and timing, so it isn't a subscription.
    addTransaction(db, { accountId: w, date: `${month}-${String(3 + m).padStart(2, '0')}`, amountMinor: -(500000 + m * 700000), description: 'Bónus', category: 'Groceries' });
  }
  addTransaction(db, { accountId: w, date: '2026-10-20', amountMinor: -9900000, description: 'Bónus', category: 'Groceries' });
  // Stopped months ago.
  for (const m of ['01', '02', '03', '04']) addTransaction(db, { accountId: w, date: `2026-${m}-15`, amountMinor: -99000, description: 'Old gym', category: 'Health' });
  return db;
}

test('repeating charges are found, stopped ones and irregular ones are not', () => {
  const found = detectRecurring(recurringDb(), { today: '2026-10-25', currency: 'ISK' });
  assert.deepEqual(found.map((r) => r.name), ['Spotify']);
  const [spotify] = found;
  assert.deepEqual([spotify.cadence, spotify.amount, spotify.nextDate], ['Monthly', 179000, '2026-11-08']);
  assert.equal(spotify.priceChange, 0); // The rise was two charges ago.
  const atRise = detectRecurring(recurringDb(), { today: '2026-09-10', currency: 'ISK' });
  assert.ok(atRise.length >= 1);
});

test('trends, merchants, unusual charges and weekday profile', () => {
  const db = recurringDb();
  const trends = categoryTrends(db, { month: '2026-10', currency: 'ISK' });
  const groceries = trends.find((t) => t.category === 'Groceries');
  assert.equal(groceries.series.length, 7);
  assert.equal(groceries.current, 500000 + 7000000 + 9900000);
  assert.ok(groceries.changePct > 0);
  assert.equal(trends.some((t) => t.category === 'Income'), false);

  const merchants = topMerchants(db, { end: '2026-10', months: 1, currency: 'ISK' });
  assert.equal(merchants[0].name, 'Bónus');
  assert.equal(merchants[0].count, 2);

  const unusual = unusualTransactions(db, { month: '2026-10', currency: 'ISK' });
  assert.equal(unusual[0].amount, 9900000);

  const week = weekdayProfile(db, { today: '2026-10-25', currency: 'ISK' });
  assert.equal(week.length, 7);
  assert.ok(week.some((v) => v > 0));
});

test('the forecast adds what is due and the everyday rate to what is spent', () => {
  const db = recurringDb();
  const f = forecastMonth(db, { month: '2026-11', today: '2026-11-05', currency: 'ISK' });
  assert.deepEqual(f.due.map((d) => [d.name, d.date]), [['Spotify', '2026-11-08']]);
  assert.ok(Math.abs(f.projectedSpending - (f.spent + f.dueTotal + f.everydayPerDay * 25)) <= 25);
  assert.ok(f.projectedSpending > f.spent);
  assert.ok(f.projectedIncome > 0);

  const past = forecastMonth(db, { month: '2026-09', today: '2026-11-05', currency: 'ISK' });
  assert.equal(past.progress.left, 0);
  assert.equal(past.projectedSpending, past.spent);
  assert.equal(past.due.length, 0);
});

test('net worth history walks back from today and ends at today', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'W' });
  addTransaction(db, { accountId: w, date: '2026-09-10', amountMinor: 100000, description: 'A', category: 'Income' });
  addTransaction(db, { accountId: w, date: '2026-11-10', amountMinor: -30000, description: 'B', category: 'Shopping' });
  const history = netWorthHistory(db, { end: '2026-11', count: 4, currency: 'ISK' });
  assert.deepEqual(history.map((h) => h.total), [0, 100000, 100000, 70000]);
  assert.equal(history.at(-1).total, netWorth(db, 'ISK').total);
});

test('deleting a custom category keeps its transactions in totals', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'W' });
  addCategory(db, { name: 'Dog', head: 'Lifestyle' });
  assert.throws(() => addCategory(db, { name: 'dog', head: 'Lifestyle' }), /exists/);
  addTransaction(db, { accountId: w, date: '2026-11-01', amountMinor: -500, description: 'Food', category: 'Dog' });
  deleteCategory(db, 'Dog');
  assert.equal(getSummary(db, '2026-11', 'ISK').spending, 500);
  assert.throws(() => deleteCategory(db, 'Groceries'), /Built-in/);
});

test('a backup restores exactly, and bad files are refused without harm', () => {
  const db = openDb();
  loadDemoData(db, TODAY);
  const before = exportBackup(db);
  const fresh = openDb();
  restoreBackup(fresh, JSON.parse(JSON.stringify(before)));
  assert.deepEqual(exportBackup(fresh).tables.transactions, before.tables.transactions);
  assert.deepEqual(getWallets(fresh), getWallets(db));
  assert.deepEqual(getGoals(fresh, 'ISK'), getGoals(db, 'ISK'));
  assert.throws(() => restoreBackup(db, { nope: true }), /backup/);
  assert.equal(countTransactions(db), before.tables.transactions.length);
  assert.ok(transactionsCsv(db).startsWith('Date;Account'));
});

test('a backup without the newer columns restores, as the desktop export does', () => {
  const db = openDb();
  restoreBackup(db, { app: 'krona', tables: {
    accounts: [{ id: 'csv:savings', source: 'csv', name: 'Savings', currency: 'ISK', balance_minor: 500, balance_date: '2026-10-01' }],
    transactions: [{ id: 1, account_id: 'csv:savings', external_id: 'h:1', date: '2026-10-01', amount_minor: 500, currency: 'ISK', description: 'A', details: '', desc_key: 'a', search_text: 'a', category: 'Uncategorized', manual: 0 }],
  } });
  assert.equal(getWallets(db)[0].kind, 'savings');
  assert.equal(countTransactions(db), 1);
});

test('reset empties the app but keeps built-in categories', () => {
  const db = openDb();
  loadDemoData(db, TODAY);
  resetAll(db);
  assert.equal(countTransactions(db), 0);
  assert.equal(getWallets(db).length, 0);
  assert.equal(getGoals(db, 'ISK').length, 0);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM categories').get().n > 10);
});

test('demo data gives every analytic something to show', () => {
  const db = openDb();
  loadDemoData(db, TODAY);
  const args = { month: '2026-11', today: TODAY, currency: 'ISK' };
  const names = detectRecurring(db, args).map((r) => r.name);
  for (const name of ['Húsaleiga Alma', 'Spotify', 'Netflix']) assert.ok(names.includes(name), name);
  assert.ok(detectRecurring(db, args).find((r) => r.name === 'Spotify').amount === 179000);
  assert.equal(netWorth(db, 'ISK').total, 347435400);
  const figures = keyFigures(db, args);
  assert.ok(figures.savingsRate > 0 && figures.savingsRate < 1);
  assert.ok(figures.runwayMonths > 0);
  assert.ok(getBudgetView(db, '2026-11', 'ISK', TODAY).hasPlan);
});

test('calculators', () => {
  const grown = savingsGrowth({ start: 0, monthly: 1000, annualRate: 0, years: 2 });
  assert.equal(grown.balance, 24000);
  assert.ok(savingsGrowth({ start: 1000, monthly: 0, annualRate: 12, years: 1 }).balance > 1126);
  const loan = loanPayment({ principal: 1200, annualRate: 0, years: 1 });
  assert.deepEqual([Math.round(loan.payment), loan.months], [100, 12]);
  const faster = loanPayment({ principal: 100000, annualRate: 6, years: 10, extra: 500 });
  assert.ok(faster.months < 120);
  assert.ok(faster.interest < loanPayment({ principal: 100000, annualRate: 6, years: 10 }).interest);
});

test('the desktop database can be exported and restored, read-only', { skip: !safeExists(resolve(ROOT, 'data/finance.db')) }, () => {
  const source = new DatabaseSync(resolve(ROOT, 'data/finance.db'), { readOnly: true });
  const tables = {};
  for (const t of ['accounts', 'transactions', 'rules', 'transfer_links', 'transfer_rejections', 'imports', 'import_transactions']) {
    tables[t] = source.prepare(`SELECT * FROM ${t}`).all();
  }
  const db = openDb();
  const result = restoreBackup(db, { app: 'krona', version: 1, tables });
  assert.equal(countTransactions(db), tables.transactions.length);
  assert.equal(result.accounts, tables.accounts.length);
  // Totals must be the same as the desktop app apart from anything now counted as saving, when pay
  // is counted in the month it lands, as the desktop app does.
  setPaydaySetting(db, 'off');
  const month = db.prepare('SELECT substr(MAX(date), 1, 7) AS m FROM transactions').get().m;
  const { income, spending } = getSummary(db, month, 'ISK');
  const raw = source.prepare(`SELECT COALESCE(SUM(CASE WHEN amount_minor > 0 THEN amount_minor END), 0) AS income, COALESCE(-SUM(CASE WHEN amount_minor < 0 THEN amount_minor END), 0) AS spending
    FROM transactions WHERE substr(date, 1, 7) = ? AND currency = 'ISK' AND category != 'Transfers'`).get(month);
  assert.deepEqual({ income, spending }, { income: raw.income, spending: raw.spending });
  assert.doesNotThrow(() => forecastMonth(db, { month, today: `${month}-15`, currency: 'ISK' }));
});

function safeExists(path) {
  try { readFileSync(path, { flag: 'r' }).length; return true; } catch { return false; }
}

test('pacing counts the biggest charge once and waits for a week of spending', () => {
  const db = openDb();
  const wallet = createWallet(db, { name: 'Spending' });
  setPlanLine(db, '2026-11', 'Housing', 23500000);
  setPlanLine(db, '2026-11', 'Groceries', 3000000);
  addTransaction(db, { accountId: wallet, date: '2026-11-01', amountMinor: -23500000, description: 'Rent', category: 'Housing' });
  addTransaction(db, { accountId: wallet, date: '2026-11-01', amountMinor: -500000, description: 'Bónus', category: 'Groceries' });
  addTransaction(db, { accountId: wallet, date: '2026-11-02', amountMinor: -500000, description: 'Bónus', category: 'Groceries' });
  assert.deepEqual(getBudgetView(db, '2026-11', 'ISK', '2026-11-02').atRisk, []);
  for (const day of ['03', '05', '07']) addTransaction(db, { accountId: wallet, date: `2026-11-${day}`, amountMinor: -500000, description: 'Bónus', category: 'Groceries' });
  assert.deepEqual(getBudgetView(db, '2026-11', 'ISK', '2026-11-10').atRisk.map((l) => l.name), ['Groceries']);
});

test('ways to save are concrete, sorted, and leave essentials alone', () => {
  const db = openDb();
  loadDemoData(db, TODAY);
  const ways = waysToSave(db, { today: TODAY, currency: 'ISK' });
  assert.ok(ways.length >= 4);
  assert.deepEqual(ways.map((w) => w.yearly), [...ways.map((w) => w.yearly)].sort((a, b) => b - a));
  assert.equal(new Set(ways.map((w) => w.id)).size, ways.length);
  for (const w of ways) {
    assert.ok(w.yearly > 0 && w.monthly === Math.round(w.yearly / 12), w.id);
    assert.ok(!['Housing', 'School fees', 'Groceries'].includes(w.category), w.id);
  }
  assert.ok(ways.find((w) => w.id.startsWith('sub:') && w.title.includes('Netflix')));
  const spotify = ways.find((w) => w.title.includes('Spotify'));
  assert.equal(spotify.yearly, 179000 * 12);
  assert.deepEqual(waysToSave(openDb(), { today: TODAY, currency: 'ISK' }), []);
});

test('picked cuts persist, and the forecast grows faster with them', () => {
  const db = openDb();
  loadDemoData(db, TODAY);
  for (const w of getWallets(db)) setWalletGrowth(db, w.id, { rateBp: 0 }); // Flat first, so the sums are plain.
  assert.equal(getPicked(db).size, 0);
  setPicked(db, new Set(['a', 'b']));
  assert.deepEqual([...getPicked(db)], ['a', 'b']);
  const plain = savingForecast(db, { today: TODAY, currency: 'ISK', months: 12 });
  assert.equal(plain.points.length, 13);
  // The pace is the plan's Savings line, and only the savings wallets are forecast.
  assert.equal(plain.pace, getPlan(db, '2026-11').get('Savings'));
  assert.ok(plain.planned && plain.pace > 0);
  const savingsWallets = getWallets(db).filter((w) => w.kind === 'savings' && w.currency === 'ISK');
  assert.equal(plain.points[0].baseline, savingsWallets.reduce((sum, w) => sum + w.balance, 0));
  assert.equal(plain.points[12].baseline - plain.points[0].baseline, plain.pace * 12);
  setPlanLine(db, '2026-11', 'Savings', 200000);
  assert.equal(savingForecast(db, { today: TODAY, currency: 'ISK', months: 12 }).pace, 200000);
  setPlanLine(db, '2026-11', 'Savings', plain.pace);
  assert.equal(plain.growth.baseline, 0);
  const cut = savingForecast(db, { today: TODAY, currency: 'ISK', months: 12, extraMonthly: 5000000 });
  assert.equal(cut.points[12].withCuts - cut.points[12].baseline, 5000000 * 12);
  for (const g of cut.goals) assert.ok(g.withCuts <= g.baseline, g.name);
  // Goals queue up: the second can't be reached before the money for both is in.
  const [first, second] = cut.goals;
  assert.equal(second.baseline, Math.ceil((first.left + second.left) / cut.pace));
  assert.ok(second.baseline >= first.baseline);
  const empty = savingForecast(openDb(), { today: TODAY, currency: 'ISK' });
  assert.equal(empty.pace, 0);
  assert.equal(empty.planned, false);
  assert.ok(empty.points.every((p) => p.baseline === 0));
});

test('interest and investment returns compound in the forecast', () => {
  const db = openDb();
  loadDemoData(db, TODAY);
  const savings = getWallets(db).find((w) => w.name === 'Savings');
  assert.equal(savings.growth_bp, 550); // The demo's savings account pays interest.
  assert.equal(getSaveInto(db, 'ISK'), savings.id); // New savings go to the biggest savings wallet.
  assert.throws(() => setWalletGrowth(db, savings.id, { rateBp: 9000, kind: 'market' }), /rate/);
  assert.throws(() => setWalletGrowth(db, savings.id, { rateBp: 700 }), /interest or investments/);

  setWalletGrowth(db, savings.id, { rateBp: 700, kind: 'market' });
  const grown = savingForecast(db, { today: TODAY, currency: 'ISK', months: 24 });
  // Worked out by hand: the fund compounds to exactly 7% a year, and the monthly pace lands in it.
  const year = savingForecast(db, { today: TODAY, currency: 'ISK', months: 12 });
  let fund = savings.balance;
  for (let m = 0; m < 12; m++) fund = fund * 1.07 ** (1 / 12) + year.pace;
  assert.ok(Math.abs(year.points[12].baseline - (year.start - savings.balance + fund)) <= 1);
  assert.ok(grown.growth.baseline > 0 && grown.growth.withCuts >= grown.growth.baseline);
  assert.deepEqual(grown.growing.map((w) => [w.name, w.rateBp, w.kind]), [['Savings', 700, 'market']]);

  // With nowhere to put new savings, only what's already in the fund grows.
  setSaveInto(db, null);
  assert.equal(getSaveInto(db, 'ISK'), null);
  const loose = savingForecast(db, { today: TODAY, currency: 'ISK', months: 24 });
  assert.ok(loose.growth.baseline < grown.growth.baseline);
  assert.ok(loose.goals.every((g, i) => g.baseline >= grown.goals[i].baseline));
});

test('money already in savings earns its interest in the forecast, wherever it sits', () => {
  const db = openDb();
  setPlanLine(db, '2026-11', 'Savings', 100000_00);
  // A bank savings account that came in as an everyday wallet, with its rate set: still counted.
  const account = createWallet(db, { name: 'Vaxtareikningur', balanceMinor: 2000000_00 });
  setWalletGrowth(db, account, { rateBp: 600, kind: 'interest' });
  const school = createWallet(db, { name: 'Skóli', kind: 'savings', balanceMinor: 500000_00 });
  setWalletPurpose(db, school, 'School fees');
  setWalletGrowth(db, school, { rateBp: 600, kind: 'interest' });
  setSaveInto(db, account);
  const f = savingForecast(db, { today: TODAY, currency: 'ISK', months: 12 });
  assert.equal(f.start, 2000000_00); // The school money isn't savings.
  // By hand: 6% a year paid monthly is half a percent a month, on the balance and each month's saving.
  let pot = 2000000_00;
  for (let m = 0; m < 12; m++) pot = pot * 1.005 + 100000_00;
  assert.ok(Math.abs(f.points[12].baseline - pot) <= 1);
  assert.ok(Math.abs(f.growth.baseline - (pot - 2000000_00 - 1200000_00)) <= 1);
  assert.ok(f.growth.baseline > 2000000_00 * 0.06); // The balance alone earns more than a year's 6%.
  // From an empty account: only the new savings and the interest they earn themselves.
  let fresh = 0;
  for (let m = 0; m < 12; m++) fresh = fresh * 1.005 + 100000_00;
  assert.equal(f.points[0].freshBaseline, 0);
  assert.ok(Math.abs(f.points[12].freshBaseline - fresh) <= 1);
  assert.ok(Math.abs(f.freshGrowth.baseline - (fresh - 1200000_00)) <= 1);
  assert.ok(f.freshGrowth.baseline < f.growth.baseline);
});

test('reference numbers at either end are ignored when matching a merchant', () => {
  assert.equal(merchantKey('0412 BÓNUS'), 'bonus');
  assert.equal(merchantKey('*7781 #12 Kaffitár Laugavegi'), 'kaffitar laugavegi');
  assert.equal(merchantKey('12.03.26 1234 NETFLIX.COM'), 'netflix.com');
  assert.equal(merchantKey('N1 Ártúnshöfða'), 'n1 artunshofda'); // Letters in it: a name, not a number.
  assert.equal(merchantKey('10-11 Austurstræti'), '10-11 austurstraeti'); // A shop that is named with numbers.
  assert.equal(merchantKey('123456'), '123456'); // Nothing else to go on.
  assert.equal(merchantKey('BÓNUS 7781'), 'bonus');
  assert.equal(merchantKey('0412 Krónan Granda 12.03.26 - 5531'), 'kronan granda');
  assert.equal(merchantKey('10-11 4417'), '10-11');
  assert.equal(merchantKey('BOLT EU C'), 'bolt eu');
  assert.equal(merchantKey('BOLT EU A 4417'), 'bolt eu');
  assert.equal(merchantKey('Pizza A'), 'pizza');
  assert.equal(merchantKey('A4 Skeifunni'), 'a4 skeifunni'); // Only trimmed off the end.
  // Shown as the name in its own spelling, with what was trimmed off kept for the receipt.
  assert.deepEqual(splitMerchant('0412  BÓNUS Granda 7781'), { name: 'BÓNUS Granda', reference: '0412 · 7781' });
  assert.deepEqual(splitMerchant('BOLT EU C'), { name: 'BOLT EU', reference: 'C' });
  assert.deepEqual(splitMerchant('Netflix'), { name: 'Netflix', reference: '' });
  assert.deepEqual(splitMerchant('123456'), { name: '123456', reference: '' });

  const db = openDb();
  importCsv(db, csv('01.10.2026;0412 Pizzeria Napoli;-3.000', '08.10.2026;7781 Pizzeria Napoli;-2.500'), 'Checking');
  const [first] = getTransactions(db, {}).rows.filter((r) => r.description.startsWith('0412'));
  assert.equal(setCategory(db, first.id, 'Eating out').similar, 1);
  createRuleFrom(db, first.id);
  importCsv(db, csv('15.10.2026;Pizzeria Napoli 9903;-2.800'), 'Checking');
  assert.deepEqual(getTransactions(db, {}).rows.map((r) => r.category), ['Eating out', 'Eating out', 'Eating out']);
});

test('saved keys and rules are worked out again for older databases', () => {
  const db = openDb();
  importCsv(db, csv('01.10.2026;0412 Pizzeria Napoli;-3.000', '08.10.2026;7781 Pizzeria Napoli;-2.500'), 'Checking');
  // As an older version left it: whole-text keys, and a rule made from one of them.
  db.exec("UPDATE transactions SET desc_key = lower(description)");
  db.exec("INSERT INTO rules (pattern, category) VALUES ('0412 pizzeria napoli', 'Eating out')");
  db.exec("DELETE FROM settings WHERE key = 'keys.version'");
  prepareDb(db);
  assert.deepEqual(db.prepare('SELECT pattern FROM rules').all().map((r) => r.pattern), ['pizzeria napoli']);
  assert.deepEqual(getTransactions(db, {}).rows.map((r) => [r.desc_key, r.category]), [['pizzeria napoli', 'Eating out'], ['pizzeria napoli', 'Eating out']]);
});

test('money moved into a wallet set aside for school fees counts as school fees, once', () => {
  const db = openDb();
  const main = createWallet(db, { name: 'Main', balanceMinor: 2000000 });
  const school = createWallet(db, { name: 'Skólagjöld', kind: 'savings' });
  const save = createWallet(db, { name: 'Rainy day', kind: 'savings' });
  setWalletPurpose(db, school, 'School fees');
  setPlanLine(db, '2026-11', 'Income', 600000);
  setPlanLine(db, '2026-11', 'School fees', 100000);
  setPlanLine(db, '2026-11', 'Savings', 150000);
  addTransfer(db, { fromId: main, toId: school, date: '2026-11-02', amountMinor: 100000 });
  addTransfer(db, { fromId: main, toId: save, date: '2026-11-02', amountMinor: 150000 });
  // The fee itself, paid from the school wallet: already covered when the money went in.
  addTransaction(db, { accountId: school, date: '2026-11-10', amountMinor: -90000, description: 'Háskóli Íslands', category: 'School fees' });

  const view = getBudgetView(db, '2026-11', 'ISK', TODAY);
  const line = (name) => view.groups.flatMap((g) => g.lines).find((l) => l.name === name);
  assert.equal(line('School fees').actual, 100000);
  assert.equal(line('Savings').actual, 150000); // The school money isn't counted as saved.
  assert.equal(view.leftToSpend, 600000 - 250000);
  // Budget used and the pace only look at everyday spending: savings and school fees are left out.
  assert.equal(view.everydayPlanned, 0);
  assert.equal(view.everydayActual, 0);
  assert.deepEqual([...view.overBudget, ...view.unplanned, ...view.atRisk], []);
  assert.equal(monthlySeries(db, { end: '2026-11', count: 1, currency: 'ISK' })[0].everyday, 0);
  assert.deepEqual(topMerchants(db, { end: '2026-11', currency: 'ISK' }), []);

  // Moving some back out takes it off, and a wallet can be told to count for nothing.
  addTransfer(db, { fromId: school, toId: main, date: '2026-11-12', amountMinor: 10000 });
  assert.equal(getBudgetView(db, '2026-11', 'ISK', TODAY).groups.flatMap((g) => g.lines).find((l) => l.name === 'School fees').actual, 90000);
  setWalletPurpose(db, save, 'none');
  assert.equal(getBudgetView(db, '2026-11', 'ISK', TODAY).groups.find((g) => g.name === 'Savings').actual, 0);
  assert.throws(() => setWalletPurpose(db, save, 'Income'), /spending category/);
});

test('what was set aside this month comes to savings plus other set-asides, less what they paid for', () => {
  const db = openDb();
  const main = createWallet(db, { name: 'Main', balanceMinor: 2000000 });
  const school = createWallet(db, { name: 'Skólagjöld', kind: 'savings' });
  const save = createWallet(db, { name: 'Rainy day', kind: 'savings' });
  setWalletPurpose(db, school, 'School fees');
  addTransfer(db, { fromId: main, toId: school, date: '2026-11-02', amountMinor: 100000 });
  addTransfer(db, { fromId: main, toId: save, date: '2026-11-02', amountMinor: 150000 });
  addTransaction(db, { accountId: main, date: '2026-11-03', amountMinor: -20000, description: 'Sparnaður', category: 'Savings' });
  addTransaction(db, { accountId: school, date: '2026-11-10', amountMinor: -90000, description: 'Háskóli Íslands', category: 'School fees' });
  assert.deepEqual(setAsideInMonth(db, '2026-11', 'ISK'), { total: 270000, covered: 90000, names: ['School fees', 'Savings'] });
  assert.deepEqual(setAsideInMonth(db, '2026-10', 'ISK'), { total: 0, covered: 0, names: [] });
});

test('imported school accounts are set aside for school fees', () => {
  const db = openDb();
  importCsv(db, csv('01.10.2026;Innlegg;5.000'), 'Skólareikningur');
  importCsv(db, csv('01.10.2026;Innlegg;5.000'), 'Sparnaður');
  const wallets = getWallets(db);
  assert.equal(wallets.find((w) => w.name === 'Skólareikningur').purpose, 'School fees');
  assert.equal(wallets.find((w) => w.name === 'Sparnaður').purpose, null);
});

test('pay that lands at the end of a month counts towards the next one', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'Main' });
  for (const [date, amount] of [['2026-07-30', 500000], ['2026-08-28', 500000], ['2026-09-29', 500000], ['2026-10-30', 520000]]) {
    addTransaction(db, { accountId: w, date, amountMinor: amount, description: 'Laun', category: 'Income' });
  }
  addTransaction(db, { accountId: w, date: '2026-11-03', amountMinor: -40000, description: 'Bónus', category: 'Groceries' });
  addTransaction(db, { accountId: w, date: '2026-11-05', amountMinor: 3000, description: 'Refund', category: 'Groceries' });

  assert.equal(detectPayday(db), 28);
  // October's pay is November's income; the spending and refund stay where they happened.
  assert.equal(getBudgetView(db, '2026-11', 'ISK', TODAY).actualIncome, 520000);
  assert.equal(getBudgetView(db, '2026-10', 'ISK', TODAY).actualIncome, 500000);
  assert.deepEqual(monthlySeries(db, { end: '2026-11', count: 2, currency: 'ISK' }).map((m) => m.income), [500000, 520000 + 3000]);
  assert.equal(getSummary(db, '2026-11', 'ISK').income, 523000);

  // It can be set by hand, or turned off.
  setPaydaySetting(db, 25);
  assert.equal(payday(db), 25);
  setPaydaySetting(db, 'off');
  assert.equal(getBudgetView(db, '2026-11', 'ISK', TODAY).actualIncome, 0);
  assert.throws(() => setPaydaySetting(db, 12), /Choose a day/);
});

test('savings and school fees set aside after a late payday count towards the next month too', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'Main' });
  const save = createWallet(db, { name: 'Rainy day', kind: 'savings' });
  const school = createWallet(db, { name: 'Skólagjöld', kind: 'savings' });
  setWalletPurpose(db, school, 'School fees');
  addTransfer(db, { fromId: w, toId: school, date: '2026-10-29', amountMinor: 80000 });
  for (const date of ['2026-08-28', '2026-09-29', '2026-10-30']) {
    addTransaction(db, { accountId: w, date, amountMinor: 500000, description: 'Laun', category: 'Income' });
  }
  addTransfer(db, { fromId: w, toId: save, date: '2026-10-30', amountMinor: 100000 });
  addTransaction(db, { accountId: w, date: '2026-10-31', amountMinor: -20000, description: 'Sparnaður', category: 'Savings' });
  addTransfer(db, { fromId: w, toId: save, date: '2026-10-10', amountMinor: 5000 });

  const savedIn = (month) => getBudgetView(db, month, 'ISK', TODAY).groups.find((g) => g.name === 'Savings').actual;
  assert.equal(savedIn('2026-11'), 120000);
  assert.equal(savedIn('2026-10'), 5000); // Saved mid-month, from the month's own pay.
  const schoolIn = (month) => getBudgetView(db, month, 'ISK', TODAY).groups.flatMap((g) => g.lines).find((l) => l.name === 'School fees').actual;
  assert.equal(schoolIn('2026-11'), 80000);
  assert.equal(schoolIn('2026-10'), 0);
  setPaydaySetting(db, 'off');
  assert.equal(savedIn('2026-11'), 0);
  assert.equal(schoolIn('2026-10'), 80000);
});

test('pay early in the month is left alone', () => {
  const db = openDb();
  const w = createWallet(db, { name: 'Main' });
  for (const date of ['2026-08-01', '2026-09-01', '2026-10-01', '2026-10-29']) {
    addTransaction(db, { accountId: w, date, amountMinor: date.endsWith('29') ? 20000 : 500000, description: 'Laun', category: 'Income' });
  }
  assert.equal(detectPayday(db), null);
});

test('usual spending holds a month under way against the same days of earlier ones', () => {
  const db = openDb();
  const id = createWallet(db, { name: 'Main', kind: 'spending' });
  const spend = (date, kr, category = 'Groceries', description = 'Bónus') => addTransaction(db, { accountId: id, date, amountMinor: -kr * 100, description, category });
  spend('2026-07-20', 99000); // A first month that began part-way through isn't a usual one.
  for (const month of ['2026-08', '2026-09']) {
    spend(`${month}-05`, 10000);
    spend(`${month}-25`, 30000);
  }
  spend('2026-09-30', 4000);
  spend('2026-09-06', 50000, 'School fees');
  spend('2026-10-04', 16000);
  const args = { month: '2026-10', currency: 'ISK' };

  const now = usualSpending(db, { ...args, today: '2026-10-10' });
  assert.equal(now.months, 2);
  assert.deepEqual(now.categories.get('Groceries'), { spent: 1600000, usual: 1000000 });
  assert.equal(now.categories.has('School fees'), false);
  assert.equal(now.byDay.length, 31);
  assert.equal(now.byDay[9], 1000000);
  assert.equal(now.byDay.at(-1), 4200000);

  const over = usualSpending(db, { ...args, today: '2026-11-02' });
  assert.equal(over.categories.get('Groceries').usual, 4200000); // Whole months, once this one is over.

  assert.equal(usualSpending(db, { ...args, today: '2026-09-20' }), null); // Still to come.
  assert.equal(usualSpending(db, { month: '2026-09', currency: 'ISK', today: '2026-09-20' }), null); // One month isn't a habit.
  assert.equal(usualSpending(openDb(), { ...args, today: '2026-10-10' }), null);
});

test('the day pattern takes bills out of the daily average and counts quiet days', () => {
  const db = openDb();
  loadDemoData(db, '2026-12-17');
  const args = { month: '2026-12', today: '2026-12-17', currency: 'ISK' };
  const pattern = dayPattern(db, args);
  assert.deepEqual(pattern.days, dailySpending(db, args));
  assert.equal(pattern.passed, 17);
  assert.equal(pattern.quiet, 1);
  assert.equal(pattern.heavy, 3000000);
  const total = pattern.days.reduce((s, v) => s + v, 0);
  assert.ok(pattern.perDay > 0 && pattern.perDay < (total - 23500000) / 17); // Rent and the smaller bills are out.

  const day = spendingOn(db, { date: '2026-12-16', currency: 'ISK' });
  assert.deepEqual(day.map((r) => r.name), ['BÓNUS Skeifan', 'Orkan Bústaðavegi', 'Te og Kaffi']);
  assert.equal(day.reduce((s, r) => s + r.amount, 0), pattern.days[15]);
  assert.deepEqual(dayPattern(openDb(), args).perDay, 0);

  const usual = usualSpending(db, args);
  const sum = (key) => [...usual.categories.values()].reduce((s, l) => s + l[key], 0);
  assert.equal(sum('spent'), total);
  assert.ok(Math.abs(sum('usual') - usual.byDay[16]) < 100); // The two ways of adding up agree, bar rounding.
});
