import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { safeToSpend } from '../../core/analytics.js';
import { getBudgetView } from '../../core/budget.js';
import { monthName } from '../../core/dates.js';
import { BigAmount, Caps, CategoryIcon, Card, Empty, Header, LinkButton, Meter, MonthPager, Muted, Note, Page, Stats, useCategoryMap } from '../kit.js';
import { FadeIn } from '../motion.js';
import { useApp } from '../store.js';
import { color, space, type } from '../theme.js';
import { SaveTab } from './save.js';

// alone: the only line in its group. It stands for the whole group, so it's drawn as the card's title.
function PlanRow({ line, month, last, alone, share }) {
  const { open, money } = useApp();
  const categories = useCategoryMap();
  return (
    <Pressable
      onPress={() => open('planLine', { category: line.name, month, planned: line.planned })}
      style={[s.planRow, alone && s.planAlone, !last && !alone && s.line]}
      accessibilityRole="button"
      accessibilityLabel={`Plan for ${line.name}: ${money(line.planned)}`}
    >
      <CategoryIcon category={categories.get(line.name)} size={34} />
      <Text style={alone ? s.nameAlone : s.name} numberOfLines={1}>{line.name}</Text>
      {share ? <Muted>{share}</Muted> : null}
      <Text style={[s.value, alone && { color: color.accent }, line.planned === 0 && { color: color.ink2 }]} numberOfLines={1}>{money(line.planned)}</Text>
    </Pressable>
  );
}

const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

// Under the income: which month pay counts in, and a way to change it.
function PaydayLine({ view }) {
  const { open } = useApp();
  return (
    <View style={s.payday}>
      <Muted style={{ flex: 1 }}>
        {view.payday ? `Pay from the ${ordinal(view.payday)} counts towards the next month.` : 'Paid at the end of the month?'}
      </Muted>
      <LinkButton title={view.payday ? 'Change' : 'Set payday'} onPress={() => open('payday')} />
    </View>
  );
}

function PlanTab({ view, month }) {
  const { money, open } = useApp();
  const share = (g) => (g.planned > 0 ? `${Math.round((g.planned / view.plannedExpenses) * 100)}%` : null);
  const over = view.leftToBudget < 0;
  return (
    <>
      <Stats items={[['Planned', money(view.plannedExpenses)], [over ? 'Over your income' : 'Left to budget', money(Math.abs(view.leftToBudget)), over ? color.bad : undefined, true]]} />
      {view.inherited ? <Muted>Carried over from {monthName(view.inherited)}. Changing a line gives {monthName(month)} its own plan.</Muted> : null}
      {!view.hasPlan ? <Note>Start with your income, then give each category a share until nothing is left to budget.</Note> : null}
      {view.income.length === 1 ? (
        <Card style={s.aloneCard}>
          <PlanRow line={view.income[0]} month={month} alone />
          <PaydayLine view={view} />
        </Card>
      ) : (
        <Card title="Income" action={<Text style={s.groupLeft}>{money(view.plannedIncome)}</Text>}>
          {view.income.map((l, i) => <PlanRow key={l.name} line={l} month={month} last={i === view.income.length - 1} />)}
          <PaydayLine view={view} />
        </Card>
      )}
      {/* Each group says what it comes to, and its share of the plan, on its own card. */}
      {view.groups.map((g) => (g.lines.length === 1 ? (
        <Card key={g.name} style={s.aloneCard}><PlanRow line={g.lines[0]} month={month} share={share(g)} alone /></Card>
      ) : (
        <Card key={g.name} rows title={g.name} action={<View style={s.groupTotal}>{g.planned > 0 ? <Muted>{share(g)}</Muted> : null}<Text style={s.groupLeft}>{money(g.planned)}</Text></View>}>
          {g.lines.map((l, i) => <PlanRow key={l.name} line={l} month={month} last={i === g.lines.length - 1} />)}
        </Card>
      )))}
      <LinkButton title="Add category" onPress={() => open('categories')} />
    </>
  );
}

function RemainingRow({ line, alone }) {
  const { money } = useApp();
  const over = line.planned > 0 && line.actual > line.planned;
  const unplanned = line.planned === 0 && line.actual > 0;
  return (
    <View style={alone ? { gap: space.sm } : { gap: 4, paddingVertical: 6 }}>
      <View style={s.between}>
        <Text style={alone ? s.nameAlone : s.name} numberOfLines={1}>{line.name}</Text>
        <Text style={[s.value, alone && { color: color.accent }, (over || (alone && unplanned)) && { color: color.bad }]} numberOfLines={1}>
          {over || unplanned ? `${money(Math.abs(line.remaining))} over` : `${money(line.remaining)} left`}
        </Text>
      </View>
      <Meter value={line.actual} max={Math.max(line.planned, line.actual)} tint={over ? color.bad : color.accent} />
    </View>
  );
}

function RemainingTab({ view }) {
  const { money } = useApp();
  const income = view.income.filter((l) => l.planned > 0 || l.actual > 0);
  // What's left is income less spending. Part of it is in the plan; the rest hasn't been given a job.
  const planLeft = view.plannedExpenses - view.actualExpenses;
  const unbudgeted = view.leftToSpend - planLeft;
  const toCome = Math.max(0, view.plannedIncome - view.actualIncome);
  return (
    <>
      <Card>
        <Muted>{view.leftToSpend < 0 ? 'Overspent' : 'Left to spend'}</Muted>
        <BigAmount text={money(Math.abs(view.leftToSpend))} size={32} tint={view.leftToSpend < 0 ? color.bad : color.ink} style={{ marginVertical: 4 }} />
        {view.plannedExpenses > 0 ? (
          <>
            <View style={s.leftPart}>
              <View style={s.between}>
                <Text style={s.name}>{planLeft < 0 ? 'Over your plan' : 'Left in your plan'}</Text>
                <Text style={[s.value, planLeft < 0 && { color: color.bad }]}>{money(Math.abs(planLeft))}</Text>
              </View>
              <Meter height={14} value={view.actualExpenses} max={Math.max(view.plannedExpenses, view.actualExpenses)} tint={planLeft < 0 ? color.bad : color.accent} />
              <Muted>{money(view.actualExpenses)} of {money(view.plannedExpenses)} used</Muted>
            </View>
            {unbudgeted !== 0 ? (
              <View style={[s.between, s.leftRest]}>
                <Text style={s.name}>{unbudgeted < 0 ? 'Planned beyond your income' : 'Not budgeted yet'}</Text>
                <Text style={[s.value, unbudgeted < 0 && { color: color.bad }]}>{money(Math.abs(unbudgeted))}</Text>
              </View>
            ) : null}
          </>
        ) : null}
      </Card>
      {income.length === 1 ? (
        <Card style={s.aloneCard}>
          <View style={s.between}>
            <Text style={s.nameAlone} numberOfLines={1}>{income[0].name}</Text>
            <Text style={s.groupLeft} numberOfLines={1}>{money(income[0].actual)} in</Text>
          </View>
          {toCome > 0 ? <Muted>{money(toCome)} to come</Muted> : null}
          <PaydayLine view={view} />
        </Card>
      ) : income.length ? (
        <Card title="Income" action={toCome > 0 ? <Muted>{money(toCome)} to come</Muted> : null}>
          {income.map((l) => (
            <View key={l.name} style={s.planRow}>
              <Text style={s.name} numberOfLines={1}>{l.name}</Text>
              <Text style={s.value} numberOfLines={1}>{money(l.actual)} in</Text>
            </View>
          ))}
          <PaydayLine view={view} />
        </Card>
      ) : null}
      {view.groups.map((g) => {
        const lines = g.lines.filter((l) => l.planned > 0 || l.actual > 0);
        if (!lines.length) return null;
        if (lines.length === 1) return <Card key={g.name} style={s.aloneCard}><RemainingRow line={lines[0]} alone /></Card>;
        const left = g.planned - g.actual;
        return (
          <Card key={g.name} title={g.name} action={<Text style={[s.groupLeft, left < 0 && { color: color.bad }]}>{money(Math.abs(left))} {left < 0 ? 'over' : 'left'}</Text>}>
            {lines.map((l) => <RemainingRow key={l.name} line={l} />)}
          </Card>
        );
      })}
    </>
  );
}

// Everyday spending only: savings and school fees are money put aside, so they don't count as budget used.
function InsightsTab({ view }) {
  const { db, version, money, today, currency } = useApp();
  const safe = useMemo(() => safeToSpend(db, { month: view.month, today, currency }), [db, version, view.month, today, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!view.hasPlan) return <Empty title="No plan yet" text="Plan this month's budget and Krona shows how your spending is keeping pace with it." />;
  const pctTime = view.progress.total ? view.progress.day / view.progress.total : 0;
  const pctUsed = view.everydayPlanned ? view.everydayActual / view.everydayPlanned : 0;
  const ahead = pctUsed > pctTime + 0.1;
  // Everything worth a look, in one list: over the plan, heading over, then not planned at all.
  const notes = [
    ...view.overBudget.map((l) => ({ key: l.name, tone: 'bad', text: `${l.name} is ${money(-l.remaining)} over the plan.` })),
    ...view.atRisk.slice(0, 3).map((l) => ({ key: l.name, tone: 'warn', text: `${l.name} is on course for ${money(l.projected)}, with ${money(l.planned)} planned.` })),
    ...view.unplanned.map((l) => ({ key: l.name, tone: 'info', text: `${l.name}: ${money(l.actual)} spent with nothing planned.` })),
  ];
  return (
    <>
      <Card>
        {view.progress.left > 0 ? (
          <>
            <Caps>Safe to spend per day</Caps>
            <BigAmount text={money(safe.perDay)} size={32} tint={safe.left < 0 ? color.bad : color.ink} style={{ marginVertical: 2 }} />
            {/* The sum written out, so the figure can be checked. */}
            <View style={s.sum}>
              <SumLine label="Income" value={money(safe.income)} />
              {safe.setAside ? <SumLine label="Savings and school fees" value={`− ${money(safe.setAside)}`} /> : null}
              <SumLine label="Spent so far" value={`− ${money(safe.spent)}`} />
              {safe.due ? <SumLine label="Bills still due" value={`− ${money(safe.due)}`} /> : null}
              <SumLine label={`Left for ${safe.days} day${safe.days === 1 ? '' : 's'}`} value={money(safe.left)} total bad={safe.left < 0} />
            </View>
          </>
        ) : null}
        <View style={{ gap: 12, marginTop: view.progress.left > 0 ? space.lg : 0 }}>
          <View style={{ gap: 4 }}>
            <View style={s.between}><Muted>Month gone</Muted><Text style={s.value}>{Math.round(pctTime * 100)}%</Text></View>
            <Meter value={pctTime} max={1} tint={color.ink3} />
          </View>
          <View style={{ gap: 4 }}>
            <View style={s.between}><Muted>Budget used</Muted><Text style={s.value}>{Math.round(pctUsed * 100)}%</Text></View>
            <Meter value={pctUsed} max={1} tint={ahead ? color.bad : color.accent} />
          </View>
          <Muted>
            {ahead ? 'Spending is ahead of the calendar. Big bills early in the month can do this.' : 'Spending is keeping pace with the calendar.'} Savings and school fees aren't counted.
          </Muted>
        </View>
      </Card>
      {notes.length ? (
        <Card title="Worth a look">
          <View style={{ gap: 8 }}>
            {notes.map((n) => <Note key={n.key} tone={n.tone}>{n.text}</Note>)}
          </View>
        </Card>
      ) : null}
    </>
  );
}

function SumLine({ label, value, total, bad }) {
  return (
    <View style={[s.between, total && s.sumTotal]}>
      <Text style={total ? s.sumLabelTotal : s.sumLabel}>{label}</Text>
      <Text style={[total ? s.value : s.sumValue, bad && { color: color.bad }]}>{value}</Text>
    </View>
  );
}

export function BudgetScreen() {
  const { db, version, budgetMonth, setBudgetMonth, currency, today, currencies, open, budgetSegment: segment, setBudgetSegment: setSegment } = useApp();
  const view = useMemo(() => getBudgetView(db, budgetMonth, currency, today), [db, version, budgetMonth, currency, today]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1 }}>
      <Header
        title="Budget"
        value={currencies.length > 1 ? currency : undefined}
        onPressValue={currencies.length > 1 ? () => open('filter') : undefined}
        segments={['Plan', 'Remaining', 'Save', 'Insights']}
        segment={segment}
        onSegment={setSegment}
      />
      <Page>
        {/* Saving looks ahead from today, so it has no month to page through. */}
        {segment === 'Save' ? null : <MonthPager month={budgetMonth} onChange={setBudgetMonth} />}
        <FadeIn key={segment} style={{ gap: space.lg }}>
          {segment === 'Save' ? <SaveTab /> : null}
          {segment === 'Plan' ? <PlanTab view={view} month={budgetMonth} /> : null}
          {segment === 'Remaining' ? <RemainingTab view={view} /> : null}
          {segment === 'Insights' ? <InsightsTab view={view} /> : null}
        </FadeIn>
      </Page>
    </View>
  );
}

const s = StyleSheet.create({
  payday: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm },
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, alignItems: 'center' },
  line: { borderBottomWidth: 1, borderBottomColor: color.line },
  planRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingVertical: space.md },
  planAlone: { paddingVertical: 0 },
  aloneCard: { paddingVertical: space.lg },
  name: { ...type.rowTitle, flex: 1 },
  nameAlone: { ...type.cardTitle, flex: 1 },
  value: type.amount,
  // How a whole group stands: as loud as the amounts, not a grey aside.
  groupLeft: { ...type.amount, color: color.accent },
  groupTotal: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  leftPart: { gap: 6, marginTop: space.sm },
  leftRest: { borderTopWidth: 1, borderTopColor: color.line, marginTop: space.md, paddingTop: space.md },
  sum: { gap: 6, marginTop: space.sm },
  sumLabel: type.muted,
  sumValue: { ...type.muted, fontVariant: ['tabular-nums'] },
  sumTotal: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: 6 },
  sumLabelTotal: { ...type.rowTitle, fontSize: 14 },
});
