import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { getCurrencies, latestMonth } from '../core/db.js';
import { monthOf, todayIso } from '../core/dates.js';
import { getSetting, setSetting } from '../core/wallets.js';
import { haptic } from './motion.js';
import { openAppDb } from './sqlite';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

function groupThousands(digits) {
  return digits.replace(/\B(?=(\d{3})+$)/g, '.');
}

// Written out because not every phone ships Icelandic number formats.
export function formatMoney(minor, currency = 'ISK') {
  if (currency === 'ISK') {
    const whole = Math.round(Math.abs(minor) / 100);
    return `${minor < 0 && whole > 0 ? '-' : ''}${groupThousands(String(whole))} kr.`;
  }
  const [whole, cents] = (Math.abs(minor) / 100).toFixed(2).split('.');
  return `${minor < 0 ? '-' : ''}${groupThousands(whole)},${cents} ${currency}`;
}

let db;
function getDb() {
  db ??= openAppDb();
  return db;
}

export function AppProvider({ children }) {
  const database = getDb();
  const [version, setVersion] = useState(0);
  const [overviewMonth, setOverviewMonth] = useState(null);
  const [budgetSegment, setBudgetSegment] = useState('Plan'); // Shared so Overview can open Budget on Save.
  const [accountId, setAccountId] = useState(null);
  const [pickedCurrency, setPickedCurrency] = useState(null);
  const [categories, setCategories] = useState(null); // A Set of ticked categories, or null for all.
  const [hidden, setHidden] = useState(() => getSetting(database, 'hideAmounts') === '1');
  const [sheets, setSheets] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [toastState, setToast] = useState(null);
  const toastTimer = useRef(null);

  const today = todayIso();
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const toast = useCallback((message, action) => {
    clearTimeout(toastTimer.current);
    setToast({ message, action });
    toastTimer.current = setTimeout(() => setToast(null), action ? 9000 : 4000);
  }, []);

  // Runs a change, refreshes every screen, and shows the outcome. Returns true if it worked.
  const act = useCallback(async (fn, success) => {
    try {
      const result = await fn();
      haptic.success();
      bump();
      const message = typeof success === 'function' ? success(result) : success;
      if (message) toast(message);
      return true;
    } catch (err) {
      haptic.warn();
      toast(err.message);
      return false;
    }
  }, [bump, toast]);

  const value = useMemo(() => {
    const currencies = getCurrencies(database);
    const currency = pickedCurrency && currencies.includes(pickedCurrency) ? pickedCurrency : currencies.includes('ISK') ? 'ISK' : currencies[0] ?? 'ISK';
    const latest = latestMonth(database);
    return {
      db: database,
      version,
      bump,
      today,
      currency,
      currencies,
      setCurrency: setPickedCurrency,
      accountId,
      setAccountId,
      categories,
      setCategories,
      latest,
      hasData: Boolean(latest),
      // One month for every tab, so Overview, Budget and Analytics always agree.
      overviewMonth: overviewMonth ?? latest ?? monthOf(today),
      setOverviewMonth,
      budgetMonth: overviewMonth ?? latest ?? monthOf(today),
      setBudgetMonth: setOverviewMonth,
      budgetSegment,
      setBudgetSegment,
      hidden,
      setHidden: (next) => { setSetting(database, 'hideAmounts', next ? '1' : '0'); setHidden(next); },
      money: (minor, cur = currency) => (hidden ? `••••• ${cur === 'ISK' ? 'kr.' : cur}` : formatMoney(minor, cur)),
      open: (name, props = {}) => setSheets((s) => [...s, { name, props, key: `${Date.now()}${s.length}` }]),
      closeSheet: () => setSheets((s) => s.slice(0, -1)),
      closeAll: () => setSheets([]),
      sheets,
      dialog,
      confirm: setDialog,
      toast,
      toastState,
      clearToast: () => setToast(null),
      act,
    };
  }, [database, version, bump, today, pickedCurrency, accountId, categories, overviewMonth, budgetSegment, hidden, sheets, dialog, toast, toastState, act]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
