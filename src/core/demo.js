import { inTransaction } from './db.js';
import { addDays, daysInMonth, monthOf, shiftMonth } from './dates.js';
import { setPlanLine, saveGoal } from './budget.js';
import { addTransfer, createWallet, addTransaction, setWalletBalance, setWalletGrowth } from './wallets.js';

// A small repeatable random source, so the demo looks the same each time.
function random(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const kr = (n) => Math.round(n) * 100;
// name, category, times a month, typical amount, spread
const EVERYDAY = [
  ['BÓNUS Skeifan', 'Groceries', 6, 14000, 9000],
  ['Krónan Lindum', 'Groceries', 3, 9000, 6000],
  ['Dominos Pizza', 'Eating out', 2, 5200, 1500],
  ['Te og Kaffi', 'Eating out', 4, 1300, 500],
  ['Orkan Bústaðavegi', 'Transport', 2, 10500, 2500],
  ['Hopp', 'Transport', 2, 900, 400],
  ['Sambíóin', 'Entertainment', 1, 3700, 1200],
  ['ELKO Lindum', 'Shopping', 0.5, 16000, 12000],
  ['Lyfja', 'Health', 1, 3900, 2200],
];
// day, name, category, amount, spread
const MONTHLY = [
  [1, 'Laun', 'Income', 780000, 0],
  [2, 'Húsaleiga Alma', 'Housing', -235000, 0],
  [3, 'Veitur', 'Utilities', -14500, 1800],
  [5, 'Síminn', 'Phone & internet', -9990, 0],
  [8, 'Spotify', 'Subscriptions', -1590, 0],
  [12, 'Netflix', 'Subscriptions', -2290, 0],
  [17, 'World Class', 'Health', -12900, 0],
];

// Everything here is made up. It's for trying the app and goes away with Reset.
export function loadDemoData(db, today) {
  inTransaction(db, () => {
    const spending = createWallet(db, { name: 'Spending', kind: 'spending' });
    const savings = createWallet(db, { name: 'Savings', kind: 'savings' });
    const school = createWallet(db, { name: 'School fees', kind: 'savings' });
    setWalletGrowth(db, savings, { rateBp: 550, kind: 'interest' });
    const rand = random(1234);
    const thisMonth = monthOf(today);
    const add = (accountId, date, amount, description, category) => {
      if (date <= today) addTransaction(db, { accountId, date, amountMinor: kr(amount), description, category });
    };
    for (let i = 13; i >= 0; i--) {
      const month = shiftMonth(thisMonth, -i);
      const days = daysInMonth(month);
      const dated = (day) => `${month}-${String(Math.min(day, days)).padStart(2, '0')}`;
      for (const [day, name, category, amount, spread] of MONTHLY) {
        const charged = name === 'Spotify' && i < 2 ? -1790 : amount; // A price rise for the analytics to spot.
        add(spending, dated(day), charged - (spread ? rand() * spread : 0), name, category);
      }
      for (const [name, category, times, amount, spread] of EVERYDAY) {
        const count = Math.round(times + rand() * times * 0.6);
        for (let n = 0; n < count; n++) {
          add(spending, dated(1 + Math.floor(rand() * days)), -(amount + (rand() - 0.5) * spread), name, category);
        }
      }
      if (i === 5) add(spending, dated(9), -148000, 'Icelandair', 'Travel');
      if (i === 1) add(spending, dated(14), -96000, 'ELKO Lindum', 'Shopping');
      if (i % 6 === 2) add(spending, dated(4), -125000, 'Háskóli Íslands skólagjöld', 'School fees');
      for (const [to, amount, day] of [[savings, 120000, 3], [school, 25000, 3]]) {
        if (dated(day) <= today) addTransfer(db, { fromId: spending, toId: to, date: dated(day), amountMinor: kr(amount) });
      }
    }
    const plan = {
      Income: 780000, Housing: 235000, Utilities: 16000, 'Phone & internet': 10000, Groceries: 95000, 'Eating out': 30000,
      Transport: 35000, Subscriptions: 4500, Health: 20000, Shopping: 25000, Entertainment: 8000, 'School fees': 21000, Savings: 145000,
    };
    for (const [category, amount] of Object.entries(plan)) setPlanLine(db, shiftMonth(thisMonth, -2), category, kr(amount));
    saveGoal(db, { name: 'Trip to Japan', targetMinor: kr(900000), targetDate: addDays(today, 300), savedMinor: kr(210000) });
    saveGoal(db, { name: 'School fees 2027', targetMinor: kr(500000), targetDate: addDays(today, 240), accountId: school });
    setWalletBalance(db, spending, kr(96224), today);
    setWalletBalance(db, savings, kr(3181056), today);
    setWalletBalance(db, school, kr(197074), today);
  });
}
