import { useEffect, useId, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { monthName, monthShort, weekday } from '../core/dates.js';
import { haptic, prefersReducedMotion } from './motion.js';
import { color, fonts } from './theme.js';


// Inner width of a card, for charts that fill it.
export function useChartWidth() {
  const { width } = useWindowDimensions();
  return Math.min(width, 592) - 32 - 40;
}

export const compact = (minor) => {
  const v = Math.abs(minor) / 100;
  const sign = minor < 0 ? '-' : '';
  if (v >= 1e6) return `${sign}${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `${sign}${Math.round(v / 1e3)}k`;
  return `${sign}${Math.round(v)}`;
};

function bar(x, y, w, h) {
  if (h <= 0) return '';
  const r = Math.min(5, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Runs 0 → 1 when a chart appears, and again whenever `replay` changes (a new range, say).
function useEntrance(replay, duration = 650) {
  const [v] = useState(() => new Animated.Value(prefersReducedMotion() ? 1 : 0));
  useEffect(() => {
    if (prefersReducedMotion()) { v.setValue(1); return; }
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [replay]); // eslint-disable-line react-hooks/exhaustive-deps
  return v;
}

// Drag a finger along a chart to read it. Each new point gives a light tick.
// toIndex turns a position on the chart into a point. Returns the picked point (or null),
// whether a finger is down, and the props for a transparent layer laid over the chart.
function useScrub({ count, toIndex, onRelease, label, describe }) {
  const [pick, setPick] = useState(null); // { i, x0 }: the point, and where the finger came down
  const choose = (e, x0) => {
    const i = Math.max(0, Math.min(count - 1, toIndex(e.nativeEvent.locationX, e.nativeEvent.locationY)));
    if (i !== pick?.i) haptic.select();
    setPick({ i, x0 });
  };
  const step = (by) => {
    const i = Math.max(0, Math.min(count - 1, (pick?.i ?? count - 1) + by));
    setPick({ i, x0: null });
    onRelease?.(i);
  };
  const layer = {
    onStartShouldSetResponder: () => true,
    // Let the page scroll take over unless the finger is clearly sliding along the chart.
    onResponderTerminationRequest: (e) => pick?.x0 == null || Math.abs(e.nativeEvent.pageX - pick.x0) < 10,
    onResponderGrant: (e) => choose(e, e.nativeEvent.pageX),
    onResponderMove: (e) => choose(e, pick?.x0 ?? e.nativeEvent.pageX),
    onResponderRelease: () => { if (pick) { setPick({ i: pick.i, x0: null }); onRelease?.(pick.i); } },
    onResponderTerminate: () => { if (pick) setPick({ i: pick.i, x0: null }); },
    accessible: true,
    accessibilityRole: 'adjustable',
    accessibilityLabel: label,
    accessibilityValue: { text: describe(pick?.i ?? null) },
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction: (e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1),
    style: StyleSheet.absoluteFill,
  };
  return { index: pick?.i ?? null, active: pick?.x0 != null, layer };
}

// dashed: an open dot, for a line drawn dashed. The readout is also the chart's legend.
const Readout = ({ label, value, tint, dashed, big }) => (
  <View style={{ flex: 1, minWidth: 0 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {tint ? <View style={[s.swatch, dashed ? { borderColor: tint, borderWidth: 1.5 } : { backgroundColor: tint }]} /> : null}
      <Text style={s.legendText} numberOfLines={1}>{label}</Text>
    </View>
    <Text style={[s.readoutValue, big && s.readoutBig]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
  </View>
);

// What was left of each month's income. Drag across to read each month; letting go picks it.
// A month still under way (open) is only outlined, since it isn't finished.
// hidden: amounts are being kept off the screen, so the bars go without their figures.
export function KeptBars({ data, money, selected, open, hidden, onSelect }) {
  const width = useChartWidth();
  const height = 170;
  const m = { top: 20, bottom: 24 };
  const plotH = height - m.top - m.bottom;
  const high = Math.max(0, ...data.map((r) => r.net));
  const low = Math.min(0, ...data.map((r) => r.net));
  // A month that lost money hangs below the line; its figure needs room there too.
  const room = low < 0 ? 16 : 0;
  const scale = (plotH - room) / (high - low || 1);
  const zero = m.top + high * scale;
  const band = width / data.length;
  const barW = Math.max(4, Math.min(40, band * 0.74));
  const figures = data.length <= 6 && !hidden; // With more months than six they'd run into each other.
  const grow = useEntrance(data.length);
  const scrub = useScrub({
    count: data.length,
    toIndex: (lx) => Math.floor(lx / band),
    onRelease: (i) => onSelect?.(data[i].month),
    label: 'Money kept each month',
    describe: (i) => { const r = data[i ?? data.length - 1]; return `${monthName(r.month)}: income ${money(r.income)}, spent ${money(r.spending)}, kept ${money(r.net)}`; },
  });
  const found = data.findIndex((r) => r.month === selected);
  const focusIndex = scrub.index ?? (found < 0 ? data.length - 1 : found);
  const focus = data[focusIndex];
  const scaleY = grow.interpolate({ inputRange: [0, 1], outputRange: [0.02, 1] });
  const centre = (i) => band * i + band / 2;
  return (
    <View>
      <View style={s.readout}>
        <Text style={s.readoutTitle}>{monthName(focus.month)}</Text>
        <View style={s.readoutRow}>
          <Readout big label="Income" value={money(focus.income)} />
          <Readout big label="Spent" value={money(focus.spending)} />
          <Readout big label="Kept" value={money(focus.net)} />
        </View>
      </View>
      <View style={{ width, height }}>
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          <Rect x={band * focusIndex + 1} y={0} width={band - 2} height={height - m.bottom + 4} rx={10} fill={scrub.active ? color.accentSoft : color.field} />
          {low < 0 ? <Line x1={0} x2={width} y1={zero} y2={zero} stroke={color.ink3} strokeWidth={1} /> : null}
          {data.map((r, i) => {
            const on = i === focusIndex;
            const every = data.length > 12 ? 4 : data.length > 6 ? 2 : 1;
            return i % every === (data.length - 1) % every || on ? (
              <SvgText key={r.month} x={centre(i)} y={height - 6} fontSize={10.5} fill={on ? color.ink : color.ink2} fontFamily={on ? fonts.w600 : fonts.w400} textAnchor="middle">{monthShort(r.month)}</SvgText>
            ) : null;
          })}
          {figures ? data.map((r, i) => (
            <SvgText key={`f${r.month}`} x={centre(i)} y={r.net < 0 ? zero - r.net * scale + 13 : zero - r.net * scale - 6} fontSize={10.5} fontFamily={fonts.w600} fill={color.ink} textAnchor="middle">{compact(r.net)}</SvgText>
          )) : null}
        </Svg>
        {/* The bars grow out from the line when the chart appears. */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transformOrigin: `50% ${zero}px`, transform: [{ scaleY }] }]}>
          <Svg width={width} height={height}>
            {data.map((r, i) => {
              const h = Math.abs(r.net) * scale;
              if (h < 1) return null;
              const tint = r.net < 0 ? color.bad : color.accent;
              const top = r.net < 0 ? zero : zero - h;
              const rx = Math.min(6, barW / 2, h / 2);
              return r.month === open
                ? <Rect key={r.month} x={centre(i) - barW / 2 + 0.75} y={top + 0.75} width={barW - 1.5} height={Math.max(1, h - 1.5)} rx={rx} fill={color.card} stroke={tint} strokeWidth={1.5} strokeDasharray="4 3" />
                : <Rect key={r.month} x={centre(i) - barW / 2} y={top} width={barW} height={h} rx={rx} fill={tint} />;
            })}
          </Svg>
        </Animated.View>
        <View {...scrub.layer} />
      </View>
    </View>
  );
}

// Round axis values covering low to high, three or four of them, landing on zero when it's in range.
function niceTicks(low, high) {
  if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1]; // Nothing to plot yet.
  if (low === high) { low -= Math.abs(low) * 0.1 || 1; high += Math.abs(high) * 0.1 || 1; }
  const rough = (high - low) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough);
  const ticks = [];
  for (let v = Math.floor(low / step) * step; v < high + step * 0.999; v += step) ticks.push(Math.round(v / step) * step);
  return ticks;
}

// series: [{ name, color, values: (number|null)[], dashed, ahead, aheadName }]. Drag along it to read each point.
// ahead: where the line is heading, dotted on from its last value.
export function LineChart({ series, labels, height = 180, format, zero = false, label: a11y, labelEvery = 2 }) {
  const width = useChartWidth();
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const m = { top: 12, bottom: 24, left: 40, right: 14 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;
  const all = series.flatMap((x) => [...x.values, ...(x.ahead ?? [])].filter((v) => v !== null));
  // What a line says at a point: its value, or where it's heading.
  const at = (line, i) => line.values[i] ?? line.ahead?.[i] ?? null;
  const ticks = niceTicks(Math.min(...all, zero ? 0 : Infinity), Math.max(...all, zero ? 0 : -Infinity));
  const min = ticks[0];
  const max = ticks.at(-1);
  const count = labels.length;
  const x = (i) => m.left + (count > 1 ? (plotW * i) / (count - 1) : plotW / 2);
  const y = (v) => m.top + plotH - ((v - min) / (max - min || 1)) * plotH;
  const base = y(Math.max(min, Math.min(max, 0)));
  const draw = useEntrance(`${count}-${series.length}`, 900);
  const scrub = useScrub({
    count,
    toIndex: (lx) => Math.round(((lx - m.left) / plotW) * (count - 1)),
    label: a11y,
    describe: (i) => {
      const point = i ?? count - 1;
      return `${labels[point]}: ${series.map((l) => `${l.name} ${at(l, point) === null ? 'none' : format(at(l, point))}`).join(', ')}`;
    },
  });
  const latest = series[0].values.reduce((last, v, i) => (v === null ? last : i), 0);
  const focus = scrub.index ?? latest;
  // Each unbroken run of values, as [[i, v], ...].
  const runs = (values) => values.reduce((out, v, i) => {
    if (v === null) out.push([]);
    else out.at(-1).push([i, v]);
    return out;
  }, [[]]).filter((r) => r.length);
  const linePath = (run) => run.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i)},${y(v)}`).join('');
  const areaPath = (run) => `${linePath(run)}L${x(run.at(-1)[0])},${base}L${x(run[0][0])},${base}Z`;
  // The line draws itself left to right.
  const reveal = draw.interpolate({ inputRange: [0, 1], outputRange: [0, width] });
  return (
    <View>
      <View style={s.readout}>
        <Text style={s.readoutTitle}>{labels[focus]}</Text>
        <View style={s.readoutRow}>
          {series.map((line) => <Readout big key={line.name} label={line.values[focus] === null && at(line, focus) !== null ? line.aheadName : line.name} tint={line.color} dashed={line.dashed} value={at(line, focus) === null ? '–' : format(at(line, focus))} />)}
        </View>
      </View>
      <View style={{ width, height }}>
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          {ticks.map((v, i) => [
            <Line key={`l${i}`} x1={m.left} x2={width - m.right} y1={y(v)} y2={y(v)} stroke={color.line} strokeWidth={1} strokeDasharray={v === 0 ? undefined : '2 4'} />,
            <SvgText key={`t${i}`} x={m.left - 6} y={y(v) + 4} fontFamily={fonts.w400} fontSize={10.5} fill={color.ink2} textAnchor="end">{format(v, true)}</SvgText>,
          ])}
          {/* A label too close to the one being read gives way to it. */}
          {labels.map((text, i) => (i === focus || (i % labelEvery === (count - 1) % labelEvery && Math.abs(x(i) - x(focus)) > 18)) && (
            <SvgText key={i} x={x(i)} y={height - 6} fontFamily={i === focus ? fonts.w600 : fonts.w400} fontSize={10.5} fill={i === focus ? color.ink : color.ink2} textAnchor="middle">{text.startsWith('Day ') ? text.slice(4) : text.split(' ')[0].slice(0, 3)}</SvgText>
          ))}
        </Svg>
        <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, height, width: reveal, overflow: 'hidden' }}>
          <Svg width={width} height={height}>
            <Defs>
              {series.map((line, k) => (
                <LinearGradient key={line.name} id={`${gid}a${k}`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={line.color} stopOpacity={0.28} />
                  <Stop offset="1" stopColor={line.color} stopOpacity={0} />
                </LinearGradient>
              ))}
            </Defs>
            {series.map((line, k) => !line.dashed && runs(line.values).map((run) => (
              <Path key={`${line.name}a${run[0][0]}`} d={areaPath(run)} fill={`url(#${gid}a${k})`} />
            )))}
            {/* Drawn last to first, so the line the chart is about lies on top. */}
            {[...series].reverse().map((line) => line.ahead && runs(line.ahead).map((run) => (
              <Path key={`${line.name}h`} d={linePath(run)} stroke={line.color} strokeWidth={3} strokeDasharray="1 6" fill="none" strokeLinecap="round" />
            )))}
            {[...series].reverse().map((line) => runs(line.values).map((run) => (
              <Path key={`${line.name}l${run[0][0]}`} d={linePath(run)} stroke={line.color} strokeWidth={3} strokeDasharray={line.dashed ? '5 5' : undefined} fill="none" strokeLinejoin="round" strokeLinecap="round" />
            )))}
          </Svg>
        </Animated.View>
        <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Line x1={x(focus)} x2={x(focus)} y1={m.top} y2={m.top + plotH} stroke={scrub.active ? color.ink2 : color.ink3} strokeWidth={scrub.active ? 1.5 : 1} strokeDasharray="3 3" />
          {[...series].reverse().map((line) => at(line, focus) !== null && (
            <G key={line.name}>
              {/* A soft glow behind the dot, bigger while a finger is on the chart. */}
              <Circle cx={x(focus)} cy={y(at(line, focus))} r={scrub.active ? 16 : 11} fill={line.color} opacity={0.16} />
              <Circle cx={x(focus)} cy={y(at(line, focus))} r={6} fill={line.color} stroke={color.card} strokeWidth={2.5} />
            </G>
          ))}
        </Svg>
        <View {...scrub.layer} />
      </View>
    </View>
  );
}

// fit: measure from the lowest value instead of zero, for a figure that never comes near it.
export function Sparkline({ values, width = 76, height = 28, tint = color.ink2, fit }) {
  const max = fit ? Math.max(...values) : Math.max(...values, 1);
  const min = fit ? Math.min(...values) : Math.min(...values, 0);
  const x = (i) => 3 + ((width - 6) * i) / Math.max(1, values.length - 1);
  const y = (v) => 3 + (height - 6) * (1 - (v - min) / (max - min || 1));
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('');
  return (
    <Svg width={width} height={height}>
      <Path d={d} stroke={tint} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={x(values.length - 1)} cy={y(values.at(-1))} r={3} fill={tint} />
    </Svg>
  );
}

// One bar per label (weekdays). Drag along it to read each one.
export function ColumnChart({ labels, values, tint = color.accent, money }) {
  const width = useChartWidth();
  const height = 130;
  const max = Math.max(1, ...values);
  const band = width / values.length;
  const barW = Math.min(30, band - 8);
  const grow = useEntrance(values.length);
  const scrub = useScrub({
    count: values.length,
    toIndex: (lx) => Math.floor(lx / band),
    label: 'Spending by weekday',
    describe: (i) => `${labels[i ?? values.indexOf(max)]}: ${money(values[i ?? values.indexOf(max)])}`,
  });
  const focus = scrub.index ?? values.indexOf(max);
  const scaleY = grow.interpolate({ inputRange: [0, 1], outputRange: [0.02, 1] });
  return (
    <View>
      <View style={s.readout}>
        <Text style={s.readoutTitle}>{scrub.index === null ? `Busiest: ${labels[focus]}` : labels[focus]}</Text>
        <Text style={[s.readoutValue, s.readoutBig]}>{money(values[focus])}</Text>
      </View>
      <View style={{ width, height: height + 20 }}>
        <Svg width={width} height={height + 20} style={StyleSheet.absoluteFill}>
          <Line x1={0} x2={width} y1={height} y2={height} stroke={color.ink3} strokeWidth={1} />
          {values.map((v, i) => (
            <SvgText key={`t${i}`} x={band * i + band / 2} y={height + 15} fontSize={11} fontFamily={i === focus ? fonts.w600 : fonts.w400} fill={i === focus ? color.ink : color.ink2} textAnchor="middle">{labels[i]}</SvgText>
          ))}
        </Svg>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transformOrigin: `50% ${height}px`, transform: [{ scaleY }] }]}>
          <Svg width={width} height={height + 20}>
            {values.map((v, i) => {
              const h = (v / max) * (height - 6);
              const cx = band * i + band / 2;
              return <Path key={`b${i}`} d={bar(cx - barW / 2, height - h, barW, h)} fill={tint} fillOpacity={i === focus ? 1 : 0.4} />;
            })}
          </Svg>
        </Animated.View>
        <View {...scrub.layer} />
      </View>
    </View>
  );
}

// Light to dark: from nothing spent to a heavy day, each with the share of a heavy day it goes up to.
const HEAT = [[0, color.field], [0.1, '#DCEBE9'], [0.27, '#B4D3D0'], [0.5, '#7FB2AF'], [1, '#2F7C7E'], [Infinity, color.accentDeep]];

// A calendar of the month, darker on heavier spending days. Days still to come are only outlined.
// heavy: the amount from which a day gets the darkest shade.
export function DayCalendar({ month, days, passed, heavy, picked, onPick, money }) {
  const first = weekday(`${month}-01`);
  const cells = [...new Array(first).fill(null), ...days.map((v, i) => ({ day: i + 1, v }))];
  const rows = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return (
    <View style={{ gap: 4 }}>
      <View style={s.heatRow}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <Text key={i} style={s.heatHead}>{d}</Text>)}
      </View>
      {rows.map((row, r) => (
        <View key={r} style={s.heatRow}>
          {Array.from({ length: 7 }, (_, i) => {
            const cell = row[i];
            if (!cell) return <View key={i} style={s.heatCell} />;
            const ahead = cell.day > passed && !cell.v;
            const level = HEAT.findIndex(([upTo]) => cell.v <= upTo * heavy);
            const on = cell.day === picked;
            return (
              <Pressable
                key={i}
                disabled={ahead}
                onPress={() => { haptic.select(); onPick(cell.day); }}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: ahead }}
                accessibilityLabel={ahead ? String(cell.day) : `${cell.day}: ${money(cell.v)}`}
                style={({ pressed }) => [
                  s.heatCell,
                  ahead ? s.heatAhead : { backgroundColor: HEAT[level][1] },
                  on && s.heatFocus,
                  pressed && { transform: [{ scale: 0.9 }] },
                ]}
              >
                <Text style={[s.heatText, (ahead || !cell.v) && { color: color.ink2 }, !ahead && level > 3 && { color: '#fff' }, on && { fontFamily: fonts.w600 }]}>{cell.day}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      <View style={s.heatScale}>
        <Text style={s.legendText}>{money(0)}</Text>
        {HEAT.map(([, tint]) => <View key={tint} style={[s.heatStep, { backgroundColor: tint }]} />)}
        <Text style={s.legendText}>{money(heavy)} and up</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  swatch: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontFamily: fonts.w400, fontSize: 12.5, color: color.ink2 },
  readout: { marginBottom: 12, gap: 4 },
  readoutTitle: { fontFamily: fonts.w500, fontSize: 13, color: color.ink2 },
  readoutRow: { flexDirection: 'row', gap: 10 },
  readoutValue: { fontSize: 15, fontFamily: fonts.w600, letterSpacing: -0.2, color: color.ink, marginTop: 2, fontVariant: ['tabular-nums'] },
  readoutBig: { fontSize: 18, letterSpacing: -0.4 },
  heatRow: { flexDirection: 'row', gap: 4 },
  heatHead: { flex: 1, textAlign: 'center', fontSize: 11, color: color.ink2, fontFamily: fonts.w600 },
  heatCell: { flex: 1, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  heatAhead: { borderWidth: 1, borderStyle: 'dashed', borderColor: color.ink3 },
  heatScale: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 },
  heatStep: { width: 20, height: 10, borderRadius: 3 },
  heatFocus: { borderWidth: 2, borderColor: color.rust },
  heatText: { fontFamily: fonts.w400, fontSize: 12, color: color.ink },
});
