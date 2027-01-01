import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { usualSpending } from '../../core/analytics.js';
import { setAsideInMonth } from '../../core/budget.js';
import { GROUPS } from '../../core/categorize.js';
import { getSummary } from '../../core/db.js';
import { monthName, monthOf } from '../../core/dates.js';
import { getCategories } from '../../core/wallets.js';
import { BigAmount, Caps, Card, Chip, Chips, Icon, IconCircle, LinkButton, Meter, Muted, StackBar, Stats } from '../kit.js';
import { useApp } from '../store.js';
import { color, fonts, palette, space, type } from '../theme.js';

export function useSummary() {
  const { db, version, overviewMonth, currency, accountId, categories } = useApp();
  return useMemo(() => {
    // With nothing ticked, an empty name matches nothing, which is what the figures should show.
    const ticked = categories ? (categories.size ? [...categories] : ['']) : [];
    const summary = getSummary(db, overviewMonth, currency, accountId, ticked);
    // Across all wallets, what's left is after what was put aside for savings, school fees and the
    // like: that money is spoken for. (One wallet, or a few categories, shows just their own figures.)
    if (accountId || categories) return summary;
    const aside = setAsideInMonth(db, overviewMonth, currency);
    return { ...summary, setAside: aside.total, setAsideFor: aside.names, net: summary.net - aside.total + aside.covered };
  }, [db, version, overviewMonth, currency, accountId, categories]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function FilterNote() {
  const { categories, setCategories } = useApp();
  if (!categories) return null;
  const label = categories.size === 0 ? 'no categories' : categories.size === 1 ? [...categories][0] : `${categories.size} categories`;
  return (
    <View style={s.filterNote}>
      <Muted style={{ flex: 1 }}>Totals, charts and list are showing {label}.</Muted>
      <LinkButton title="Show all" onPress={() => setCategories(null)} />
    </View>
  );
}

// The month's totals. A month still under way says so, so they aren't read as the whole month.
export function TotalsRow({ summary }) {
  const { money, overviewMonth, today } = useApp();
  const soFar = overviewMonth === monthOf(today) ? ' so far' : '';
  return (
    <View style={s.totals}>
      <Stats items={[
        [`Income${soFar}`, money(summary.income)],
        [`Spent${soFar}`, money(summary.spending)],
        ['Left', money(summary.net), summary.net < 0 ? color.bad : undefined, true],
      ]}
      />
      <SetAsideNote summary={summary} />
    </View>
  );
}

// Under the totals: what was taken off what's left because it was set aside.
function SetAsideNote({ summary }) {
  const { money } = useApp();
  if (!summary.setAside) return null;
  const names = summary.setAsideFor.map((n) => n.toLowerCase());
  const what = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return (
    <Muted style={s.aside}>
      {summary.setAside > 0 ? `Left is after ${money(summary.setAside)} set aside for ${what}.` : `Left includes ${money(-summary.setAside)} taken back out of savings.`}
    </Muted>
  );
}

const HEAD_ICONS = { Housing: 'home', Food: 'restaurant', Savings: 'trending-up', Transport: 'car', Lifestyle: 'film', Education: 'school', Other: 'help-circle' };

// How a figure stands against the usual one. Within a twentieth of it (or whatever near says), or a
// thousand krónur, is as usual.
function compare(spent, usual, money, near = 0.05) {
  const diff = spent - usual;
  if (Math.abs(diff) < Math.max(usual * near, 100000)) return { text: 'As usual', diff: 0 };
  return { text: `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than usual`, diff };
}

// Where the month's money went, by head category or by category, each against what's usual by now.
export function SpendingTab() {
  const { db, version, setCategories, categories, money, overviewMonth, today, currency, accountId } = useApp();
  const summary = useSummary();
  const [mode, setMode] = useState('head');
  const meta = useMemo(() => new Map(getCategories(db).map((c) => [c.name, c])), [db, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const usual = useMemo(() => usualSpending(db, { month: overviewMonth, today, currency, accountId }), [db, version, overviewMonth, today, currency, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const headOf = (name) => meta.get(name)?.head ?? 'Other';
  // The everyday lines, held against the same days of earlier months. School fees and the like aren't in it.
  const lines = [...(usual?.categories ?? [])].filter(([name]) => !categories || categories.has(name));
  const against = (pick) => {
    const some = lines.filter(([name]) => pick(name));
    return some.length ? { spent: some.reduce((sum, [, l]) => sum + l.spent, 0), usual: some.reduce((sum, [, l]) => sum + l.usual, 0) } : null;
  };
  const rows = mode === 'head'
    ? GROUPS.map((name) => ({
      key: name,
      name,
      icon: HEAD_ICONS[name],
      spent: summary.categories.filter((c) => headOf(c.category) === name).reduce((sum, c) => sum + c.spent, 0),
      against: against((c) => headOf(c) === name),
    })).filter((g) => g.spent > 0).sort((a, b) => b.spent - a.spent)
    : summary.categories.map((c) => ({ key: c.category, name: c.category, icon: meta.get(c.category)?.icon, spent: c.spent, count: c.count, against: against((name) => name === c.category) }));
  const max = Math.max(1, ...rows.map((r) => Math.max(r.spent, r.against?.usual ?? 0))) * 1.03; // A little room, so a mark never sits on the very end.
  // The biggest eight get their own colour; the rest share one grey.
  const SLICES = 8;
  const tintOf = (i) => (i < SLICES ? palette[i] : color.ink3);
  const parts = rows.slice(0, SLICES).map((r, i) => ({ key: r.key, value: r.spent, color: palette[i] }));
  const rest = rows.slice(SLICES).reduce((sum, r) => sum + r.spent, 0);
  if (rest > 0) parts.push({ key: 'rest', value: rest, color: color.ink3 });
  const underWay = overviewMonth === monthOf(today);
  const all = against(() => true);
  const total = all && compare(all.spent, all.usual, money, 0.01);
  const apart = all ? summary.spending - all.spent : 0; // Paid this month, but not an everyday cost.
  return (
    <>
      <FilterNote />
      {rows.length ? (
        <Card>
          <Caps>{underWay ? 'Spent so far' : `Spent in ${monthName(overviewMonth)}`}</Caps>
          <BigAmount text={money(summary.spending)} size={32} style={{ marginVertical: 2 }} />
          {total ? (
            <View style={s.total}>
              {total.diff ? <Icon name={total.diff > 0 ? 'arrow-up' : 'arrow-down'} size={15} color={total.diff > 0 ? color.warn : color.good} /> : null}
              <Text style={[s.totalText, total.diff > 0 && { color: color.warn }]}>{total.text}{underWay ? ' by now' : ''}</Text>
            </View>
          ) : null}
          {apart > 0 ? <Muted>Not counting {money(apart)} for school fees and the like.</Muted> : null}
          <View style={{ marginTop: space.md }}>
            <StackBar parts={parts} label={rows.map((r) => `${r.name} ${Math.round((r.spent / Math.max(1, summary.spending)) * 100)}%`).join(', ')} />
          </View>
        </Card>
      ) : null}
      <Chips even>
        <Chip label="Head categories" on={mode === 'head'} onPress={() => setMode('head')} />
        <Chip label="Categories" on={mode === 'cat'} onPress={() => setMode('cat')} />
      </Chips>
      {rows.length ? (
        <Card rows title="By category">
          {usual ? (
            <View style={s.key}>
              <View style={s.keyMark} />
              <Muted>{underWay ? 'The mark is your usual by now' : 'The mark is your usual month'}</Muted>
            </View>
          ) : null}
          {rows.map((r, i) => {
            const only = categories?.size === 1 && categories.has(r.name);
            const note = r.against && compare(r.against.spent, r.against.usual, money);
            const share = `${Math.round((r.spent / Math.max(1, summary.spending)) * 100)}%`;
            return (
              <Pressable
                key={r.key}
                disabled={mode === 'head'}
                onPress={() => setCategories(only ? null : new Set([r.name]))}
                accessibilityRole={mode === 'head' ? undefined : 'button'}
                style={[s.spendRow, i < rows.length - 1 && s.spendLine]}
              >
                <IconCircle name={r.icon ?? 'pricetag'} />
                <View style={{ flex: 1, gap: 5 }}>
                  <View style={s.between}>
                    <Text style={s.spendName} numberOfLines={1}>{r.name}{only ? ' (showing only this)' : ''}</Text>
                    <Text style={s.amount}>{money(r.spent)}</Text>
                  </View>
                  <Meter value={r.spent} max={max} tint={tintOf(i)} mark={r.against?.usual} />
                  <View style={s.between}>
                    <Muted style={[{ flex: 1 }, note?.diff > 0 && s.more]} numberOfLines={1}>{note ? note.text : r.count ? `${r.count} ${r.count === 1 ? 'payment' : 'payments'}` : ''}</Muted>
                    <Muted>{share}</Muted>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </Card>
      ) : <Muted>No spending this month.</Muted>}
    </>
  );
}

const s = StyleSheet.create({
  totals: { gap: 6 },
  aside: { fontSize: 13, paddingHorizontal: 4 },
  amount: type.amount,
  total: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  totalText: { ...type.rowTitle, fontSize: 14, color: color.accent, flex: 1 },
  key: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  keyMark: { width: 3, height: 14, borderRadius: 1.5, backgroundColor: color.ink },
  more: { color: color.warn, fontFamily: fonts.w500 },
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, alignItems: 'center' },
  spendRow: { flexDirection: 'row', gap: 12, paddingVertical: 12, alignItems: 'center' },
  spendLine: { borderBottomWidth: 1, borderBottomColor: color.line },
  spendName: { fontSize: 15.5, fontFamily: fonts.w500, color: color.ink, flex: 1 },
  filterNote: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
