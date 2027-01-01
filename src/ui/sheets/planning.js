import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { categoryTrends, detectRecurring } from '../../core/analytics.js';
import { deleteGoal, getGoals, getPlan, monthsUntil, saveGoal, setPlanLine } from '../../core/budget.js';
import { SAVINGS_CATEGORY } from '../../core/categorize.js';
import { loanPayment, savingsGrowth } from '../../core/calculators.js';
import { getTransactions } from '../../core/db.js';
import { detectPayday, EARLIEST_PAYDAY, getPaydaySetting, LATEST_PAYDAY, setPaydaySetting } from '../../core/payday.js';
import { addDays, lastDay, monthName, monthOf, shortDate } from '../../core/dates.js';
import { getCategories, getWallets } from '../../core/wallets.js';
import { AmountField, Body, Button, Caps, Chip, Chips, Field, LinkButton, Meter, MonthField, Muted, Note, Row } from '../kit.js';
import { formatMoney, useApp } from '../store.js';
import { cardShadow, color, fonts, type } from '../theme.js';
import { SheetFrame } from './host.js';
import { TxRow } from '../txrow.js';

const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

// When pay arrives at the end of the month, it counts towards the month it's meant for.
export function PaydaySheet() {
  const { db, act, closeSheet } = useApp();
  const [choice, setChoice] = useState(() => getPaydaySetting(db));
  const detected = detectPayday(db);
  const days = Array.from({ length: LATEST_PAYDAY - EARLIEST_PAYDAY + 1 }, (_, i) => EARLIEST_PAYDAY + i);
  const save = async () => {
    if (await act(() => setPaydaySetting(db, choice), 'Saved. Your budget and totals follow it.')) closeSheet();
  };
  return (
    <SheetFrame title="When you're paid" footer={<Button title="Save" onPress={save} />}>
      <Body>If your pay lands at the end of the month, it's meant for the next one. Krona can count it there, so each month has its own pay to budget with.</Body>
      <Chips even>
        <Chip label="Find it for me" on={choice === 'auto'} onPress={() => setChoice('auto')} />
        <Chip label="Count it when it lands" on={choice === 'off'} onPress={() => setChoice('off')} />
      </Chips>
      {choice === 'auto' ? (
        <Muted>{detected ? `Your pay usually comes from the ${ordinal(detected)}, so pay from then on counts towards the next month.` : 'Your pay comes early in the month, so it counts where it lands. Krona checks again as new pay comes in.'}</Muted>
      ) : null}
      <Caps>Or pick the day</Caps>
      <Chips>{days.map((d) => <Chip key={d} label={ordinal(d)} on={choice === d} onPress={() => setChoice(d)} />)}</Chips>
      <Muted>Only income moves. Spending, the transaction list and your balances keep their real dates.</Muted>
    </SheetFrame>
  );
}

export function PlanLineSheet({ category, month, planned }) {
  const { db, act, closeSheet, currency, money } = useApp();
  const [amount, setAmount] = useState(planned ?? 0);
  const trend = categoryTrends(db, { month, currency }).find((t) => t.category === category);
  const suggestions = [];
  if (trend?.average) suggestions.push(['6-month average', Math.round(trend.average / 10000) * 10000]);
  const save = async () => {
    if (await act(() => setPlanLine(db, month, category, amount))) closeSheet();
  };
  return (
    <SheetFrame title={category} footer={<Button title="Save" onPress={save} />}>
      <AmountField label={`Plan for ${monthName(month)}`} value={amount} onChange={setAmount} currency={currency} autoFocus />
      {suggestions.map(([label, value]) => (
        <Row key={label} title={label} subtitle={money(value)} last right={<LinkButton title="Use" onPress={() => setAmount(value)} />} />
      ))}
      <Muted>This carries forward to later months until you change it.</Muted>
    </SheetFrame>
  );
}

export function FilterSheet({ withCategories }) {
  const { db, accountId, setAccountId, currency, currencies, setCurrency, categories, setCategories, closeSheet } = useApp();
  const wallets = getWallets(db);
  const all = getCategories(db).map((c) => c.name);
  const isOn = (name) => !categories || categories.has(name);
  const toggle = (name) => {
    const next = new Set(categories ?? all);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setCategories(next.size === all.length ? null : next);
  };
  const pickWallet = (id) => {
    setAccountId(id);
    // A wallet's transactions are in its own currency, so follow it rather than show an empty view.
    const wallet = wallets.find((w) => w.id === id);
    if (wallet && currencies.includes(wallet.currency)) setCurrency(wallet.currency);
  };
  return (
    <SheetFrame title="Show" footer={<Button title="Done" onPress={closeSheet} />}>
      <Caps>Wallet</Caps>
      <Chips>
        <Chip label="All wallets" on={!accountId} onPress={() => pickWallet(null)} />
        {wallets.map((w) => <Chip key={w.id} label={w.name} on={accountId === w.id} onPress={() => pickWallet(w.id)} />)}
      </Chips>
      {currencies.length > 1 ? <Caps>Currency</Caps> : null}
      {currencies.length > 1 ? <Chips>{currencies.map((c) => <Chip key={c} label={c} on={c === currency} onPress={() => setCurrency(c)} />)}</Chips> : null}
      {withCategories ? (
        <>
          <View style={s.between}>
            <Caps>Categories</Caps>
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <LinkButton title="All" onPress={() => setCategories(null)} />
              <LinkButton title="None" onPress={() => setCategories(new Set())} />
            </View>
          </View>
          <Chips>{all.map((name) => <Chip key={name} label={name} on={isOn(name)} onPress={() => toggle(name)} />)}</Chips>
          <Muted>This narrows the totals, charts and list together. Transfers can be listed but never count towards totals.</Muted>
        </>
      ) : null}
    </SheetFrame>
  );
}

export function GoalsSheet() {
  const { db, currency, open, money, today } = useApp();
  const goals = getGoals(db, currency);
  // Measured against what the budget plan puts into Savings each month.
  const planned = getPlan(db, monthOf(today)).get(SAVINGS_CATEGORY) ?? 0;
  return (
    <SheetFrame title="Savings goals" footer={<Button title="Add a goal" onPress={() => open('goal')} />}>
      {goals.length === 0 ? <Body>Set a target and Krona works out what you need to put aside each month.</Body> : null}
      {goals.map((g) => {
        const months = monthsUntil(g.target_date, today);
        const needed = months ? Math.ceil(g.left / months) : null;
        const onTrack = needed !== null && planned >= needed;
        return (
          <View key={g.id} style={s.goal}>
            <View style={s.between}>
              <Text style={s.goalName} numberOfLines={1}>{g.name}</Text>
              <LinkButton title="Edit" onPress={() => open('goal', { goal: g })} />
            </View>
            <Meter value={g.saved} max={g.target_minor} height={14} />
            <Muted>{money(g.saved)} of {money(g.target_minor)}{g.walletName ? ` · follows ${g.walletName}` : ''}</Muted>
            {g.left === 0 ? <Note tone="good">Reached. Well done.</Note> : null}
            {g.left > 0 && needed !== null ? (
              <Note tone={onTrack ? 'good' : 'warn'}>
                {money(needed)} a month to reach it by the end of {monthName(monthOf(g.target_date))}. {planned ? `Your plan puts aside ${money(planned)} a month.` : 'Your plan has nothing for Savings yet.'}
              </Note>
            ) : null}
          </View>
        );
      })}
    </SheetFrame>
  );
}

export function GoalSheet({ goal }) {
  const { db, act, closeSheet, confirm, today, money } = useApp();
  const wallets = getWallets(db);
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal?.target_minor ?? 0);
  const [saved, setSaved] = useState(goal?.saved_minor ?? 0);
  const [hasDate, setHasDate] = useState(goal ? Boolean(goal.target_date) : true);
  const [date, setDate] = useState(goal?.target_date ?? lastDay(monthOf(addDays(today, 365))));
  const [accountId, setAccountId] = useState(goal?.account_id ?? null);
  const have = accountId ? wallets.find((w) => w.id === accountId)?.balance ?? 0 : saved;
  const left = target - have;
  const save = async () => {
    const worked = await act(() => saveGoal(db, { id: goal?.id, name, targetMinor: target, targetDate: hasDate ? date : null, accountId, savedMinor: saved }), 'Goal saved.');
    if (worked) closeSheet();
  };
  const remove = () => confirm({
    title: `Delete ${goal.name}?`,
    summary: 'Your wallets and transactions are not affected.',
    button: 'Delete goal',
    run: async () => { if (await act(() => deleteGoal(db, goal.id), 'Goal deleted.')) closeSheet(); },
  });
  return (
    <SheetFrame title={goal ? 'Edit goal' : 'New goal'} footer={<Button title="Save" onPress={save} />}>
      <Field label="Name" value={name} onChangeText={setName} placeholder="For example, Trip to Japan" />
      <AmountField label="Target" value={target} onChange={setTarget} />
      <Caps>Saved so far</Caps>
      <Chips>
        <Chip label="Type it in" on={!accountId} onPress={() => setAccountId(null)} />
        {wallets.map((w) => <Chip key={w.id} label={w.name} on={accountId === w.id} onPress={() => setAccountId(w.id)} />)}
      </Chips>
      {accountId ? <Muted>Progress follows this wallet's balance.</Muted> : <AmountField value={saved} onChange={setSaved} />}
      <Caps>Target date</Caps>
      <Chips>
        <Chip label="By a month" on={hasDate} onPress={() => setHasDate(true)} />
        <Chip label="No date" on={!hasDate} onPress={() => setHasDate(false)} />
      </Chips>
      {hasDate ? <MonthField value={date} onChange={setDate} today={today} /> : null}
      {hasDate && left > 0 ? <Note tone="good">Put aside {money(Math.ceil(left / monthsUntil(date, today)))} a month to make it.</Note> : null}
      {goal ? <Button title="Delete goal" kind="quiet" onPress={remove} /> : null}
    </SheetFrame>
  );
}

export function SubscriptionsSheet() {
  const { db, today, currency, money, open } = useApp();
  const list = detectRecurring(db, { today, currency });
  const monthly = list.reduce((sum, r) => sum + r.monthlyCost, 0);
  const yearly = list.reduce((sum, r) => sum + r.yearlyCost, 0);
  return (
    <SheetFrame title="Repeating payments">
      {list.length === 0 ? <Body>Nothing repeating yet. Krona looks for charges that come at a steady interval for a similar amount, at least three times.</Body> : null}
      {list.length ? (
        <View style={s.between}>
          <View><Caps>A month</Caps><Text style={s.big}>{money(monthly)}</Text></View>
          <View style={{ alignItems: 'flex-end' }}><Caps>A year</Caps><Text style={s.big}>{money(yearly)}</Text></View>
        </View>
      ) : null}
      {list.map((r, i) => (
        <Row
          key={r.key}
          title={r.name}
          subtitle={`${r.cadence} · next about ${shortDate(r.nextDate)} · ${money(r.yearlyCost)} a year${r.priceChange > 0 ? ` · up ${money(r.priceChange)}` : ''}`}
          right={<Text style={s.amount}>{money(r.amount)}</Text>}
          last={i === list.length - 1}
          onPress={() => open('merchant', { descKey: r.key, name: r.name })}
        />
      ))}
    </SheetFrame>
  );
}

export function MerchantSheet({ descKey, name }) {
  const { db, currency, money } = useApp();
  const { rows, total } = getTransactions(db, { descKey, currency, limit: 100 });
  const spent = rows.reduce((sum, t) => sum - t.amount_minor, 0);
  return (
    <SheetFrame title={name}>
      <View style={s.between}>
        <View><Caps>Total</Caps><Text style={s.big}>{money(spent)}</Text></View>
        <View style={{ alignItems: 'flex-end' }}><Caps>Times</Caps><Text style={s.big}>{total}</Text></View>
      </View>
      {rows.map((tx, i) => <TxRow key={tx.id} tx={tx} last={i === rows.length - 1} />)}
    </SheetFrame>
  );
}

export function CalculatorSheet() {
  const [mode, setMode] = useState('savings');
  return (
    <SheetFrame title="Calculators">
      <Chips>
        <Chip label="Savings growth" on={mode === 'savings'} onPress={() => setMode('savings')} />
        <Chip label="Loan" on={mode === 'loan'} onPress={() => setMode('loan')} />
      </Chips>
      {mode === 'savings' ? <SavingsCalc /> : <LoanCalc />}
    </SheetFrame>
  );
}

const number = (text) => {
  const n = Number(String(text).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const kr = (minor) => formatMoney(Math.round(minor));

function Outcome({ items }) {
  return (
    <View style={s.outcome}>
      {items.map(([label, value]) => (
        <View key={label} style={s.between}>
          <Muted>{label}</Muted>
          <Text style={s.amount}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

function SavingsCalc() {
  const [start, setStart] = useState(100000000);
  const [monthly, setMonthly] = useState(5000000);
  const [rate, setRate] = useState('6');
  const [years, setYears] = useState('10');
  const r = savingsGrowth({ start, monthly, annualRate: number(rate), years: Math.min(number(years), 80) });
  return (
    <>
      <AmountField label="Starting amount" value={start} onChange={setStart} />
      <AmountField label="Added each month" value={monthly} onChange={setMonthly} />
      <Field label="Interest a year (%)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
      <Field label="Years" value={years} onChangeText={setYears} keyboardType="decimal-pad" />
      <Outcome items={[['You end up with', kr(r.balance)], ['You paid in', kr(r.paidIn)], ['Interest earned', kr(r.interest)]]} />
      <Muted>Before tax and inflation, with interest added monthly. This is arithmetic, not financial advice.</Muted>
    </>
  );
}

function LoanCalc() {
  const [principal, setPrincipal] = useState(5000000000);
  const [rate, setRate] = useState('8');
  const [years, setYears] = useState('25');
  const [extra, setExtra] = useState(0);
  const span = Math.max(number(years), 1 / 12);
  const r = loanPayment({ principal, annualRate: number(rate), years: Math.min(span, 80), extra });
  const base = loanPayment({ principal, annualRate: number(rate), years: Math.min(span, 80) });
  const period = `${Math.floor(r.months / 12)} years ${r.months % 12} months`;
  return (
    <>
      <AmountField label="Loan" value={principal} onChange={setPrincipal} />
      <Field label="Interest a year (%)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
      <Field label="Years" value={years} onChangeText={setYears} keyboardType="decimal-pad" />
      <AmountField label="Extra paid each month" value={extra} onChange={setExtra} />
      <Outcome
        items={[
          ['Monthly payment', kr(r.payment + extra)],
          ['Paid off in', period],
          ['Total interest', kr(r.interest)],
          ...(extra ? [['Interest saved by paying extra', kr(base.interest - r.interest)]] : []),
        ]}
      />
      <Muted>A fixed-rate loan with level payments. Indexed Icelandic loans (verðtryggt) also rise with inflation, so their real cost differs. This is arithmetic, not financial advice.</Muted>
    </>
  );
}

const s = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  goal: { gap: 8, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: color.line },
  goalName: { fontSize: 16.5, fontFamily: fonts.w600, color: color.ink, flex: 1 },
  big: { fontSize: 22, fontFamily: fonts.w700, letterSpacing: -0.5, color: color.ink, marginTop: 2 },
  amount: type.amount,
  outcome: { gap: 10, padding: 16, borderRadius: 20, backgroundColor: color.card, ...cardShadow },
});
