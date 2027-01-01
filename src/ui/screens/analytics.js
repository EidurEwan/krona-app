import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  categoryTrends, cumulative, dailySpending, dayPattern, detectRecurring, forecastMonth, keyFigures, monthlySeries, netWorthHistory, spendingOn, topMerchants, unusualTransactions, usualSpending,
} from '../../core/analytics.js';
import { setAsideInMonth } from '../../core/budget.js';
import { longDate, monthName, monthOf, shiftMonth, shortDate, weekday } from '../../core/dates.js';
import { compact, DayCalendar, KeptBars, LineChart, Sparkline } from '../charts.js';
import { AlertCard, BigAmount, Card, Caps, CategoryIcon, Chip, Chips, Empty, Header, Icon, IconCircle, LinkButton, Meter, MonthPager, Muted, Note, Page, Row, StackBar, Stats, useCategoryMap } from '../kit.js';
import { FadeIn, Press } from '../motion.js';
import { useApp } from '../store.js';
import { cardShadow, color, fonts, palette, space, spendingColor, type } from '../theme.js';
import { SpendingTab } from './spending.js';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SOON = '#E3B197'; // Spending still to come: the spending colour, paler.
// Ends a sentence, unless "kr." already has.
const stop = (text) => (text.endsWith('.') ? text : `${text}.`);
const runway = (months) => (months === null ? '–' : months >= 24 ? `${Math.round(months / 12)} years` : `${months.toFixed(1).replace('.', ',')} months`);
const pct = (v) => (v === null ? '–' : `${Math.round(v * 100)}%`);

function Tile({ label, value, sub }) {
  return (
    <View style={s.tile}>
      <Caps>{label}</Caps>
      <Text style={s.tileValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {sub ? <Muted style={{ fontSize: 12 }} numberOfLines={2}>{sub}</Muted> : null}
    </View>
  );
}

function TrendsTab({ month, setMonth, args }) {
  const { db, version, currency, accountId, money, today, hidden } = useApp();
  // Six months fits a phone without the bars crowding; 12 and 24 are a tap away.
  const [range, setRange] = useState(6);
  // A month still under way would look like a drop in everything.
  const moverMonth = month >= monthOf(today) ? shiftMonth(monthOf(today), -1) : month;
  const data = useMemo(() => ({
    figures: keyFigures(db, args),
    months: monthlySeries(db, { end: month, count: range, currency, accountId }),
    worth: netWorthHistory(db, { end: month, count: range, currency }),
    trends: categoryTrends(db, { month: moverMonth, currency, accountId }),
  }), [db, version, args, month, moverMonth, range, currency, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const { figures, months, worth, trends } = data;
  const categories = useCategoryMap();
  const movers = [...trends].filter((t) => t.changePct !== null).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 4);
  const grown = worth.at(-1).total - worth[0].total;
  const running = months.some((m) => m.month === monthOf(today));
  return (
    <>
      <View style={s.tiles}>
        <Tile label="Income kept" value={pct(figures.savingsRate)} sub="Last 3 full months" />
        <Tile label="Monthly spend" value={money(figures.avgSpending)} sub="Last 3 full months" />
        <Tile label="Fixed costs" value={pct(figures.fixedShare)} sub={`${money(figures.fixedMonthly)} a month`} />
        {/* How long every wallet together would last, so it means nothing for one of them. */}
        {accountId ? null : <Tile label="Runway" value={runway(figures.runwayMonths)} sub="If income stopped" />}
      </View>
      <Chips even>
        {[6, 12, 24].map((n) => <Chip key={n} label={`${n} months`} on={range === n} onPress={() => setRange(n)} />)}
      </Chips>
      <Card title="Kept each month">
        <Muted style={{ marginTop: -space.sm, marginBottom: space.md }}>Income less spending.{running ? ` ${monthName(monthOf(today)).split(' ')[0]} is still open.` : ''}</Muted>
        <KeptBars data={months} money={money} selected={month} open={monthOf(today)} hidden={hidden} onSelect={setMonth} />
      </Card>
      <Press onPress={() => router.navigate('/wallets')} scale={0.98} style={s.worth} accessibilityRole="button" accessibilityLabel={`Net worth ${money(worth.at(-1).total)}. Open wallets`}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Caps>Net worth</Caps>
          <Text style={s.tileValue} numberOfLines={1} adjustsFontSizeToFit>{money(worth.at(-1).total)}</Text>
          <Text style={[s.grown, grown < 0 && { color: color.ink2 }]}>{grown > 0 ? '+' : ''}{money(grown)} since {monthName(worth[0].month)}</Text>
        </View>
        <Sparkline fit values={worth.map((w) => w.total)} width={96} height={48} tint={color.accent} />
      </Press>
      <Card rows title="What moved">
        <Muted>{monthName(moverMonth)} against the 6-month average</Muted>
        {movers.length === 0 ? <Muted style={{ paddingBottom: space.md }}>Needs a few months of history.</Muted> : null}
        {movers.map((t, i) => {
          const up = t.change > 0;
          return (
            <Row
              key={t.category}
              title={t.category}
              left={<CategoryIcon category={categories.get(t.category)} />}
              subtitle={`avg. ${money(t.average)}`}
              last={i === movers.length - 1}
              right={(
                <View style={s.moverRight}>
                  <Sparkline values={t.series} width={50} tint={color.ink2} />
                  <View style={s.moverFigures}>
                    <Text style={s.amount} numberOfLines={1} adjustsFontSizeToFit>{money(t.current)}</Text>
                    <View style={s.delta}>
                      <Icon name={up ? 'arrow-up' : 'arrow-down'} size={12} color={up ? color.warn : color.good} />
                      <Text style={[s.deltaText, { color: up ? color.warn : color.good }]}>{Math.abs(Math.round(t.changePct * 100))}%</Text>
                    </View>
                  </View>
                </View>
              )}
            />
          );
        })}
      </Card>
    </>
  );
}

function PatternsTab({ month, args }) {
  const { db, version, currency, accountId, today, money, open } = useApp();
  const [span, setSpan] = useState(3);
  const [tapped, setTapped] = useState(null); // { month, day }, so paging to another month starts afresh.
  const data = useMemo(() => ({
    pattern: dayPattern(db, { month, today, currency, accountId }),
    merchants: topMerchants(db, { end: month, months: span, currency, accountId, limit: 5 }),
    unusual: unusualTransactions(db, { month, currency, accountId }),
  }), [db, version, args, month, span, currency, accountId, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const { pattern, merchants, unusual } = data;
  const { days, passed, perDay, quiet, heavy } = pattern;
  // It opens on the latest day with any spending.
  const day = tapped?.month === month ? tapped.day : days.reduce((latest, v, i) => (v > 0 ? i + 1 : latest), 0);
  const date = day ? `${month}-${String(day).padStart(2, '0')}` : null;
  const bought = useMemo(() => (date ? spendingOn(db, { date, currency, accountId }) : []), [db, version, date, currency, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Card title="Day by day" action={passed ? <Muted>Tap a day</Muted> : null}>
        <DayCalendar month={month} days={days} passed={passed} heavy={heavy} picked={day} onPick={(d) => setTapped({ month, day: d })} money={money} />
        {date ? (
          <View style={s.day}>
            <View style={s.between}>
              <Text style={s.dayTitle}>{DAYS[weekday(date)]} {day} {monthName(month).split(' ')[0]}</Text>
              <Text style={s.amount}>{money(days[day - 1])}</Text>
            </View>
            {bought.length ? bought.map((b) => (
              <Press key={b.id} feel="select" scale={0.98} onPress={() => open('merchant', { descKey: b.key, name: b.name })} style={s.dayRow} accessibilityRole="button">
                <Muted style={{ flex: 1 }} numberOfLines={1}>{b.name}</Muted>
                <Text style={s.dayAmount}>{money(b.amount)}</Text>
              </Press>
            )) : <Muted style={{ paddingTop: space.xs }}>Nothing spent.</Muted>}
          </View>
        ) : null}
      </Card>
      {passed ? <Stats items={[['A day, without bills', money(perDay)], ['Days without spending', String(quiet)]]} /> : null}
      <Card rows title="Where it goes">
        <View style={{ marginTop: space.sm }}>
          <Chips even>
            {[1, 3, 12].map((n) => <Chip key={n} label={n === 1 ? '1 month' : `${n} months`} on={span === n} onPress={() => setSpan(n)} />)}
          </Chips>
        </View>
        {merchants.length === 0 ? <Muted style={{ paddingVertical: space.md }}>No spending in this period.</Muted> : null}
        {merchants.map((m, i) => (
          <Press key={m.key} feel="select" scale={0.98} onPress={() => open('merchant', { descKey: m.key, name: m.name })} style={[s.place, i < merchants.length - 1 && s.line]} accessibilityRole="button">
            <View style={s.between}>
              <Text style={s.placeName} numberOfLines={1}>{m.name}</Text>
              <Text style={s.amount}>{money(m.total)}</Text>
            </View>
            <Meter value={m.total} max={merchants[0].total} height={6} />
            <Muted>{m.count} × about {money(m.average)}</Muted>
          </Press>
        ))}
      </Card>
      {unusual.length ? (
        <Card title="Unusual charges">
          <View style={{ gap: 8 }}>
            {unusual.map((u) => <Note key={u.id}>{u.description} on {shortDate(u.date)}: {money(u.amount)}, around {u.ratio.toFixed(1)}× the usual {money(u.typical)}</Note>)}
          </View>
        </Card>
      ) : null}
    </>
  );
}

// The month's running total against the usual one, and where it's heading.
function PaceCard({ month, forecast: f, usual }) {
  const { db, version, money, currency, accountId, hidden } = useApp();
  const days = useMemo(() => dailySpending(db, { month, currency, accountId }), [db, version, month, currency, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const { day, left } = f.progress;
  if (!day) return null;
  const total = cumulative(days);
  const now = total[day - 1];
  // From today on: the everyday rate, with each bill added on the day it's expected.
  const ahead = left > 0 ? total.map((_, i) => {
    if (i < day - 1) return null;
    const due = f.due.filter((d) => Number(d.date.slice(8, 10)) <= i + 1).reduce((sum, d) => sum + d.amount, 0);
    return now + f.everydayPerDay * (i + 1 - day) + due;
  }) : null;
  const end = ahead ? ahead.at(-1) : now;
  return (
    <Card title={ahead ? 'How the month is going' : 'How the month went'}>
      <Muted style={{ marginTop: -space.sm, marginBottom: space.md }}>
        {stop(`${ahead ? 'On course for' : 'It came to'} ${money(end)}`)}{usual ? stop(` You usually reach ${money(usual.byDay.at(-1))}`) : ''}
        {f.spent > now ? ' School fees and the like aren\'t counted.' : ''}
      </Muted>
      <LineChart
        series={[
          { name: 'This month', aheadName: 'On course for', color: color.accent, values: total.map((v, i) => (i < day ? v : null)), ahead },
          ...(usual ? [{ name: 'Usual pace', color: color.ink3, values: usual.byDay, dashed: true }] : []),
        ]}
        labels={days.map((_, i) => `Day ${i + 1}`)}
        format={(v, axis) => (!axis ? money(v) : hidden ? '' : compact(v))}
        zero
        label="Running total of spending this month against your usual pace"
        labelEvery={7}
      />
    </Card>
  );
}

function ForecastTab({ month, args }) {
  const { db, version, money, open, currency, accountId } = useApp();
  const { f, usual, aside, repeating } = useMemo(() => ({
    f: forecastMonth(db, args),
    usual: usualSpending(db, args),
    aside: accountId ? null : setAsideInMonth(db, month, currency),
    repeating: detectRecurring(db, args).length,
  }), [db, version, args, month, currency, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = f.progress.left === 0;
  const short = f.projectedNet < 0;
  const name = monthName(month).split(' ')[0];
  const everyday = f.everydayPerDay * f.progress.left;
  const parts = [
    ...(f.progress.day ? [{ key: 'spent', label: done ? 'Spent' : 'Spent so far', value: f.spent, color: spendingColor }] : []),
    ...(f.dueTotal ? [{ key: 'due', label: 'Bills still due', value: f.dueTotal, color: palette[3] }] : []),
    ...(everyday ? [{ key: 'everyday', label: `Everyday, ${money(f.everydayPerDay)} a day`, value: everyday, color: SOON }] : []),
    ...(short ? [] : [{ key: 'left', label: 'Left', value: f.projectedNet, color: color.accent }]),
  ];
  // Money put aside is neither spent nor left over, so the figure says it still has to come off.
  const putAside = aside ? aside.total - aside.covered : 0;
  const names = (aside?.names ?? []).map((n) => n.toLowerCase());
  const purpose = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const notes = [
    !done && (f.hasHistory ? `If you go on as you have for ${f.progress.left} more day${f.progress.left === 1 ? '' : 's'}.` : 'More history makes this sharper.'),
    putAside > 0 && purpose && `Before the ${money(putAside)} you set aside for ${purpose}.`,
    f.projectedIncome > f.income && `Counts on ${money(f.projectedIncome - f.income)} more coming in.`,
  ].filter(Boolean);
  return (
    <>
      <Card>
        <Caps>{short ? 'Short' : 'Left'} at the end of {name}</Caps>
        <BigAmount text={money(Math.abs(f.projectedNet))} size={32} tint={short ? color.bad : color.ink} style={{ marginVertical: 2 }} />
        {notes.length ? <Muted>{notes.join(' ')}</Muted> : null}
        <View style={{ marginTop: space.md, marginBottom: space.xs }}>
          <StackBar parts={parts} height={28} label={parts.map((p) => `${p.label} ${money(p.value)}`).join(', ')} />
        </View>
        <Muted style={{ textAlign: 'right' }}>Income {money(f.projectedIncome)}</Muted>
        {parts.map((p, i) => (
          <View key={p.key} style={[s.part, i === parts.length - 1 ? { paddingBottom: 0 } : s.line]}>
            <View style={[s.swatch, { backgroundColor: p.color }]} />
            <Text style={s.partName} numberOfLines={2}>{p.label}</Text>
            <Text style={s.amount}>{money(p.value)}</Text>
          </View>
        ))}
      </Card>
      {short && !done ? <AlertCard title="Spending more than comes in">{`At this rate you'd spend ${money(-f.projectedNet)} more than you bring in this month.`}</AlertCard> : null}
      <PaceCard month={month} forecast={f} usual={usual} />
      {f.due.length ? (
        <Card rows title="Still due this month" action={<LinkButton title="All repeating" onPress={() => open('subscriptions')} />}>
          {f.due.map((d, i) => (
            <Row key={`${d.key}${d.date}`} title={d.name} subtitle={`About ${longDate(d.date)}`} last={i === f.due.length - 1} right={<Text style={s.amount}>{money(d.amount)}</Text>} />
          ))}
        </Card>
      ) : !done && repeating ? (
        <Card style={s.billsIn}>
          <IconCircle name="checkmark" size={34} bg={color.accentSoft} tint={color.accent} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.billsTitle}>All bills are in</Text>
            <Muted>Nothing repeating is due before {monthName(shiftMonth(month, 1)).split(' ')[0]}.</Muted>
          </View>
          <LinkButton title="See all" onPress={() => open('subscriptions')} />
        </Card>
      ) : null}
      <Muted>A forecast from your own history, not financial advice.</Muted>
    </>
  );
}

export function AnalyticsScreen() {
  const { overviewMonth, setOverviewMonth, today, currency, accountId, hasData, db, open } = useApp();
  const [segment, setSegment] = useState('Spending');
  const args = useMemo(() => ({ month: overviewMonth, today, currency, accountId }), [overviewMonth, today, currency, accountId]);
  const wallet = accountId ? db.prepare('SELECT name FROM accounts WHERE id = ?').get(accountId)?.name : 'All wallets';
  return (
    <View style={{ flex: 1 }}>
      {/* Which wallets it shows sits by the title, rather than as a card of its own above the content. */}
      <Header title="Analytics" value={hasData ? wallet : undefined} onPressValue={hasData ? () => open('filter') : undefined} segments={['Spending', 'Trends', 'Patterns', 'Forecast']} segment={segment} onSegment={setSegment} />
      <Page>
        {!hasData ? (
          <Empty title="Nothing to analyse yet" text="Import a statement or add a few transactions, and your trends, patterns and forecast appear here." />
        ) : (
          <>
            <MonthPager month={overviewMonth} onChange={setOverviewMonth} />
            <FadeIn key={segment} style={{ gap: space.lg }}>
              {segment === 'Spending' ? <SpendingTab /> : null}
              {segment === 'Trends' ? <TrendsTab month={overviewMonth} setMonth={setOverviewMonth} args={args} /> : null}
              {segment === 'Patterns' ? <PatternsTab month={overviewMonth} args={args} /> : null}
              {segment === 'Forecast' ? <ForecastTab month={overviewMonth} args={args} /> : null}
            </FadeIn>
          </>
        )}
      </Page>
    </View>
  );
}

const s = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: { width: '47%', flexGrow: 1, gap: space.xs, backgroundColor: color.card, borderRadius: 20, padding: space.lg, ...cardShadow },
  tileValue: type.figure,
  amount: type.amount,
  line: { borderBottomWidth: 1, borderBottomColor: color.line },
  worth: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: color.card, borderRadius: 24, paddingHorizontal: space.xl, paddingVertical: space.lg, ...cardShadow },
  grown: { ...type.label, color: color.accent, fontVariant: ['tabular-nums'] },
  day: { marginTop: space.lg, paddingTop: space.md, borderTopWidth: 1, borderTopColor: color.line },
  dayTitle: { ...type.rowTitle, fontFamily: fonts.w600, flex: 1 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingTop: space.sm },
  dayAmount: { ...type.label, fontVariant: ['tabular-nums'] },
  place: { gap: space.xs, paddingVertical: space.md },
  placeName: { ...type.rowTitle, flex: 1 },
  part: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm + 2 },
  partName: { ...type.rowTitle, flex: 1 },
  swatch: { width: 12, height: 12, borderRadius: 4 },
  billsIn: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.lg },
  billsTitle: type.rowTitle,
  moverRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  moverFigures: { width: 88, alignItems: 'flex-end' },
  delta: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  deltaText: { fontSize: 13, fontFamily: fonts.w600 },
});
