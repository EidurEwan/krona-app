import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { monthName, monthOf } from '../../core/dates.js';
import { deleteGoal, getGoals } from '../../core/budget.js';
import { getPicked, savingForecast, setPicked, setSaveInto, waysToSave } from '../../core/savings.js';
import { getSetting, getWallets, setSetting } from '../../core/wallets.js';
import { compact, LineChart } from '../charts.js';
import { BigAmount, Card, Caps, Chip, Chips, Empty, Icon, LinkButton, Meter, Muted, Row } from '../kit.js';
import { haptic, Press, SwipeRow } from '../motion.js';
import { growthText } from '../sheets/wallet.js';
import { useApp } from '../store.js';
import { color, fonts, space, type } from '../theme.js';

const RANGES = [[12, '1 year'], [24, '2 years'], [60, '5 years']];
// The list reads in three plain groups instead of one long mix.
const GROUPS = [['Subscriptions', ['subscription']], ['Bills', ['switch', 'price']], ['Everyday spending', ['category', 'habit']]];

// One short line on why each suggestion is there.
function detail(w, money) {
  const every = (w.cadence ?? '').toLowerCase();
  if (w.kind === 'subscription') return `${money(w.amount)} ${every}${w.rise > 0 ? `, up ${money(w.rise)} lately` : ''}`;
  if (w.kind === 'switch') return `${money(w.amount)} ${every} · compare providers`;
  if (w.kind === 'price') return `Up ${money(w.rise)} to ${money(w.amount)} each time`;
  if (w.kind === 'category') return `${money(w.recent)} a month lately, usually ${money(w.usual)}`;
  return `${w.perMonth} times a month at ${money(w.each)}; half as often`;
}

const months = (n) => (n === null ? 'never at this pace' : n === 0 ? 'already there' : n === 1 ? '1 month' : n < 24 ? `${n} months` : `${Math.round(n / 12)} years`);

// Everything this tab shows, worked out once per change.
export function useSaving() {
  const { db, version, today, currency, accountId } = useApp();
  return useMemo(() => {
    const ways = waysToSave(db, { today, currency, accountId });
    const picked = getPicked(db);
    const chosen = ways.filter((w) => picked.has(w.id));
    return { ways, picked, chosen, extra: chosen.reduce((sum, w) => sum + w.monthly, 0), total: ways.reduce((sum, w) => sum + w.yearly, 0) };
  }, [db, version, today, currency, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
}

// One suggestion. Tapping it takes it on (or off), which feeds the summary and forecast.
function Way({ way, on, onToggle, last }) {
  const { money, open, today } = useApp();
  const action = way.kind === 'category'
    ? ['Set a budget', () => open('planLine', { category: way.category, month: monthOf(today), planned: way.usual })]
    : ['See charges', () => open('merchant', { descKey: way.key, name: way.name })];
  return (
    <View style={[s.way, !last && s.line]}>
      <Press
        feel={null}
        scale={0.98}
        onPress={onToggle}
        style={s.wayMain}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        aria-checked={on}
        accessibilityLabel={`${way.title}, saves ${money(way.yearly)} a year`}
      >
        <View style={[s.check, on && s.checkOn]}>
          {on ? <Icon name="checkmark" size={17} color={color.card} /> : null}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={s.title} numberOfLines={2}>{way.title}</Text>
          <Text style={s.detail} numberOfLines={2}>{detail(way, money)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[s.yearly, on && { color: color.accent }]} numberOfLines={1}>{money(way.yearly)}</Text>
          <Text style={s.per}>a year</Text>
        </View>
      </Press>
      <View style={s.wayAction}><LinkButton quiet title={action[0]} onPress={action[1]} /></View>
    </View>
  );
}

// Which wallets earn interest or returns, and where new savings go. Both shape the forecast.
function GrowthCard({ forecast }) {
  const { db, version, currency, accountId, open, bump } = useApp();
  const wallets = useMemo(
    () => getWallets(db).filter((w) => w.currency === currency && w.balance !== null && (w.kind !== 'spending' || w.growth_bp > 0)),
    [db, version, currency], // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (accountId) return null;
  const into = (id) => { setSaveInto(db, id); haptic.select(); bump(); };
  return (
    <Card title="Interest and returns">
      {wallets.map((w, i) => (
        <Row
          key={w.id}
          left={<View style={[s.rateDot, w.growth_bp > 0 && s.rateDotOn]}><Icon name={w.growth_kind === 'market' ? 'trending-up' : 'cash-outline'} size={17} color={w.growth_bp > 0 ? color.card : color.ink2} /></View>}
          title={w.name}
          subtitle={growthText(w)}
          last={i === wallets.length - 1}
          onPress={() => open('growth', { id: w.id })}
        />
      ))}
      {!wallets.length ? <Muted>Add a savings wallet to have its interest or returns counted.</Muted> : null}
      <Caps style={{ marginTop: space.md, marginBottom: space.sm }}>New savings go into</Caps>
      <Chips>
        {wallets.map((w) => <Chip key={w.id} label={w.name} on={forecast.into === w.id} onPress={() => into(w.id)} />)}
        <Chip label="Nowhere growing" on={!forecast.into} onPress={() => into(null)} />
      </Chips>
    </Card>
  );
}

// Every goal, with how long it takes at your pace. Tap to edit; slide left to edit or delete.
function GoalsCard({ forecast, extra }) {
  const { db, version, currency, accountId, money, open, confirm, act } = useApp();
  // In the order they're funded: soonest target date first, like the forecast.
  const goals = useMemo(
    () => getGoals(db, currency).sort((a, b) => (a.target_date ?? '9999').localeCompare(b.target_date ?? '9999') || a.id - b.id),
    [db, version, currency], // eslint-disable-line react-hooks/exhaustive-deps
  );
  if (accountId) return null;
  const timing = new Map(forecast.goals.map((g) => [g.id, g]));
  const remove = (g) => confirm({
    title: `Delete ${g.name}?`,
    summary: 'Your wallets and transactions are not affected.',
    button: 'Delete goal',
    run: () => act(() => deleteGoal(db, g.id), 'Goal deleted.'),
  });
  return (
    <Card title="Your goals" action={<LinkButton title="Add" onPress={() => open('goal')} />}>
      {!goals.length ? <Muted>Set a target, and Krona shows how soon your saving gets you there.</Muted> : null}
      {goals.map((g, i) => {
        const t = timing.get(g.id);
        const faster = t && t.baseline !== null && t.withCuts !== null && t.withCuts < t.baseline;
        return (
          <SwipeRow
            key={g.id}
            style={[i < goals.length - 1 && s.line]}
            accessibilityLabel={`${g.name}, ${money(g.saved)} of ${money(g.target_minor)}`}
            renderIcon={(name) => <Icon name={name} size={20} color={color.card} />}
            actions={[
              { label: 'Edit', icon: 'create-outline', tint: color.accent, onPress: () => open('goal', { goal: g }) },
              { label: 'Delete', icon: 'trash-outline', tint: color.bad, onPress: () => remove(g) },
            ]}
          >
            {({ close, isOpen }) => (
              <Press feel="select" scale={0.98} onPress={() => (isOpen() ? close() : open('goal', { goal: g }))} style={s.goal}>
                <View style={s.goalTop}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.title} numberOfLines={1}>{g.name}</Text>
                    <Muted>{money(g.saved)} of {money(g.target_minor)}</Muted>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    {g.left === 0 ? <Text style={[s.yearly, { color: color.accent }]}>Reached</Text> : (
                      <>
                        <Text style={[s.yearly, faster && { color: color.accent }]}>{t ? months(extra > 0 ? t.withCuts : t.baseline) : '–'}</Text>
                        {faster ? <Text style={s.per}>instead of {months(t.baseline)}</Text> : null}
                      </>
                    )}
                  </View>
                </View>
                <Meter value={g.saved} max={g.target_minor} />
              </Press>
            )}
          </SwipeRow>
        );
      })}
      {goals.length ? <Muted style={{ marginTop: space.sm }}>Saving for one goal at a time, soonest date first. Slide a goal left to edit or delete it.</Muted> : null}
    </Card>
  );
}

export function SaveTab() {
  const { db, version, bump, today, currency, accountId, money, setBudgetSegment } = useApp();
  const [range, setRange] = useState(24);
  // Whether the chart starts from what's already in your savings wallets, or from zero. Remembered.
  const [withSaved, setWithSaved] = useState(() => getSetting(db, 'save.chartWithSaved', '1') === '1');
  const showSaved = (next) => { setSetting(db, 'save.chartWithSaved', next ? '1' : '0'); setWithSaved(next); haptic.select(); };
  const { ways, picked, chosen, extra, total } = useSaving();
  const forecast = useMemo(
    () => savingForecast(db, { today, currency, accountId, months: range, extraMonthly: extra }),
    [db, version, today, currency, accountId, range, extra], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const toggle = (id) => {
    const next = new Set(picked);
    if (next.has(id)) { next.delete(id); haptic.select(); } else { next.add(id); haptic.success(); }
    setPicked(db, next);
    bump();
  };
  const clear = () => { setPicked(db, new Set()); haptic.select(); bump(); };

  if (!forecast.months) {
    return <Empty title="Nothing to go on yet" text="Once a full month of spending is in, Krona can find ways to save and show where your money is heading." />;
  }
  // From today counts only new savings and the interest they earn, as if the account started empty.
  const growthOf = withSaved ? forecast.growth : forecast.freshGrowth;
  const growth = extra > 0 ? growthOf.withCuts : growthOf.baseline;
  // From zero, so the gap the cuts make is what you see, not what you already have.
  const saved = (key) => forecast.points.map((p) => (withSaved ? p[key] : p[key === 'baseline' ? 'freshBaseline' : 'freshWithCuts']));
  const groups = GROUPS.map(([title, kinds]) => [title, ways.filter((w) => kinds.includes(w.kind))]).filter(([, list]) => list.length);
  const planSavings = () => { setBudgetSegment('Plan'); haptic.select(); };
  return (
    <>
      {/* The one summary. It changes as you tick cuts, right above the list you tick them in. */}
      <Card>
        <Caps>Each month you plan to save</Caps>
        <BigAmount text={money(forecast.pace)} size={32} tint={color.ink} style={{ marginVertical: 2 }} />
        {extra > 0 ? (
          <View style={s.plus}>
            <Icon name="arrow-up-circle" size={22} color={color.accent} />
            <Text style={s.plusText}>{money(extra)} more a month with {chosen.length} cut{chosen.length === 1 ? '' : 's'}</Text>
          </View>
        ) : forecast.planned ? (
          <Muted>From the Savings line of your budget plan. Tick a few cuts below to see what they add.</Muted>
        ) : (
          <>
            <Muted>Nothing is planned for Savings yet, so only what your savings already earn is counted.</Muted>
            <LinkButton title="Plan your savings" onPress={planSavings} />
          </>
        )}
      </Card>

      {ways.length ? (
        <Card title="Ways to save" action={chosen.length ? <LinkButton title="Clear" onPress={clear} /> : null}>
          <Text style={[s.running, chosen.length > 0 && { color: color.accent }]}>
            {chosen.length ? `${chosen.length} picked · ${money(extra * 12)} a year` : `Up to ${money(total)} a year`}
          </Text>
          {groups.map(([title, list]) => (
            <View key={title} style={s.group}>
              <Caps>{title}</Caps>
              {list.map((w, i) => <Way key={w.id} way={w} on={picked.has(w.id)} onToggle={() => toggle(w.id)} last={i === list.length - 1} />)}
            </View>
          ))}
        </Card>
      ) : (
        <Card title="Ways to save"><Muted>Nothing stands out. Your everyday spending is at its usual level and nothing repeating has gone up.</Muted></Card>
      )}

      <Card title={withSaved ? 'Your savings' : 'Saved from today'} rows>
        <View style={s.startChips}><Chips even>
          <Chip label="With what's saved" on={withSaved} onPress={() => showSaved(true)} />
          <Chip label="From today" on={!withSaved} onPress={() => showSaved(false)} />
        </Chips></View>
        <LineChart
          series={[
            ...(extra > 0 ? [{ name: 'With your cuts', color: color.accent, values: saved('withCuts') }] : []),
            { name: 'As planned', color: extra > 0 ? color.ink3 : color.accent, values: saved('baseline'), dashed: extra > 0 },
          ]}
          labels={forecast.points.map((p) => monthName(p.month))}
          format={(v, axis) => (axis ? compact(v) : money(v))}
          labelEvery={range / 6}
          zero
          label={withSaved ? 'Your savings, including what is already saved' : 'Money saved from today'}
        />
        <View style={s.rangeChips}><Chips even>{RANGES.map(([n, label]) => <Chip key={n} label={label} on={range === n} onPress={() => setRange(n)} />)}</Chips></View>
        <Muted style={{ marginBottom: space.md }}>
          {withSaved && forecast.start ? `Starts from the ${money(forecast.start)} already in your savings. ` : ''}
          {!withSaved && forecast.start ? 'Only your new savings, as if the account started empty. ' : ''}
          {growth > 0 ? `Includes ${money(growth)} from interest and returns. ` : ''}
          Assumes you put aside what's planned every month{forecast.growing.some((w) => w.kind === 'market') ? ', and investments growing steadily, which real markets never do' : ''}.
        </Muted>
      </Card>

      <GrowthCard forecast={forecast} />

      <GoalsCard forecast={forecast} extra={extra} />
    </>
  );
}

// A small card for Overview that leads into the Save tab.
export function SaveTeaser({ saving, onOpen }) {
  const { money } = useApp();
  const { ways, chosen, extra, total } = saving;
  return (
    <Press onPress={onOpen} scale={0.98} style={s.teaser} accessibilityRole="button" accessibilityLabel={`Ways to save, up to ${money(total)} a year`}>
      <View style={s.teaserIcon}><Icon name="leaf" size={20} color={color.card} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.teaserTitle}>{chosen.length ? `${money(extra * 12)} a year saved` : `Save up to ${money(total)} a year`}</Text>
        <Text style={s.teaserText} numberOfLines={1}>
          {chosen.length ? `${chosen.length} of ${ways.length} cuts picked` : `${ways.length} idea${ways.length === 1 ? '' : 's'} to pick from`}
        </Text>
      </View>
      <Icon name="chevron-forward" size={20} color={color.accentDeep} />
    </Press>
  );
}

const s = StyleSheet.create({
  line: { borderBottomWidth: 1, borderBottomColor: color.line },
  way: { paddingVertical: space.md, gap: space.xs },
  wayMain: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  wayAction: { paddingLeft: 26 + space.md, alignItems: 'flex-start' },
  // An empty ring until it's ticked, so it reads as something to tick.
  check: { width: 26, height: 26, marginTop: 1, borderRadius: 13, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: color.ink3 },
  checkOn: { backgroundColor: color.accent, borderColor: color.accent },
  startChips: { marginTop: space.md, marginBottom: space.lg },
  rangeChips: { marginVertical: space.md },
  title: type.rowTitle,
  detail: { ...type.label, color: color.ink2, lineHeight: 18 },
  yearly: { ...type.amount, fontVariant: ['tabular-nums'] },
  per: { ...type.label, color: color.ink2 },
  plus: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs },
  plusText: { ...type.rowTitle, color: color.accent, flex: 1 },
  running: { ...type.label, color: color.ink2, marginTop: -space.xs },
  group: { marginTop: space.md },
  goal: { gap: space.sm, paddingVertical: space.md, backgroundColor: color.card },
  goalTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rateDot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: color.field },
  rateDotOn: { backgroundColor: color.accent },
  // A soft tint rather than a dark block, so it doesn't outshout the wallet above it.
  teaser: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: 24, backgroundColor: color.accentSoft },
  teaserIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accent },
  teaserTitle: { fontFamily: fonts.w600, fontSize: 16, color: color.accentDeep },
  teaserText: { ...type.label, color: color.accentDeep },
});
