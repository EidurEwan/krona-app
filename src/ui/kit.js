import { Ionicons } from '@expo/vector-icons';
import { Children, cloneElement, isValidElement, useId, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Line, LinearGradient, Rect, Stop } from 'react-native-svg';
import { parseAmount, parseDate } from '../core/csv.js';
import { addDays, lastDay, monthName, monthOf, monthShort, shiftMonth } from '../core/dates.js';
import { getCategories } from '../core/wallets.js';
import { FadeIn, haptic, Press, Slider } from './motion.js';
import { useApp } from './store.js';
import { cardShadow, color, fonts, softShadow, space, type } from './theme.js';

export const Icon = Ionicons;

// iOS ignores the alpha in an rgba() stop colour, so it's split into a colour and an opacity.
function splitStop(tint) {
  const m = /^rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/.exec(tint);
  return m ? { stopColor: `rgb(${m[1]}, ${m[2]}, ${m[3]})`, stopOpacity: Number(m[4]) } : { stopColor: tint, stopOpacity: 1 };
}

// Fills its parent, which should clip it with overflow: 'hidden'. stops: [[offset, color], ...]
// It measures the parent and draws at that exact size: on iOS a "100%" SVG falls back to a default size.
export function Gradient({ stops, horizontal, diagonal }) {
  const id = `g${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [size, setSize] = useState(null);
  const end = diagonal ? { x2: '1', y2: '1' } : horizontal ? { x2: '1', y2: '0' } : { x2: '0', y2: '1' };
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (!size || size.width !== width || size.height !== height) setSize({ width, height });
      }}
    >
      {size ? (
        <Svg width={size.width} height={size.height}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" {...end}>
              {stops.map(([offset, tint]) => <Stop key={offset} offset={String(offset)} {...splitStop(tint)} />)}
            </LinearGradient>
          </Defs>
          <Rect width={size.width} height={size.height} fill={`url(#${id})`} />
        </Svg>
      ) : null}
    </View>
  );
}

export function Header({ title, value, onPressValue, segments, segment, onSegment, right, top }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.header, { paddingTop: insets.top + 8 }]}>
      <FadeIn intro distance={-12} duration={360} style={s.headerInner}>
      {top ?? (
        <View style={s.headerRow}>
          <Pressable disabled={!onPressValue} onPress={onPressValue} style={s.headerTitle} accessibilityRole={onPressValue ? 'button' : undefined}>
            <Text style={s.headerLabel} numberOfLines={1}>{title}</Text>
            {value ? <Text style={s.headerValue} numberOfLines={1}>{value}</Text> : null}
            {onPressValue ? <Icon name="chevron-expand" size={16} color={color.ink2} style={{ marginLeft: 2 }} /> : null}
          </Pressable>
          {right ? <View style={s.headerRight}>{right}</View> : null}
        </View>
      )}
      {segments ? (
        <View style={s.segments} accessibilityRole="tablist">
          <Slider count={segments.length} index={segments.indexOf(segment)} inset={space.xs} style={s.segmentOn} />
          {segments.map((name) => (
            <Press
              key={name}
              feel="select"
              scale={0.97}
              onPress={() => { if (name !== segment) onSegment(name); }}
              style={[s.segment, segments.length > 3 && { paddingHorizontal: 0 }]}
              accessibilityRole="tab"
              accessibilityState={{ selected: name === segment }}
            >
              <Text style={[s.segmentText, segments.length > 3 && s.segmentTextSmall, name === segment && s.segmentTextOn]} numberOfLines={1}>{name}</Text>
            </Press>
          ))}
        </View>
      ) : null}
      </FadeIn>
    </View>
  );
}

// The line across the top of Overview. Tapping it starts a search of every transaction.
export function SearchBar({ value, onChangeText, active, onActivate, onCancel, placeholder, children }) {
  return (
    <View style={s.searchBar}>
      <Icon name="search" size={20} color={color.ink2} />
      {active ? (
        <TextInput value={value} onChangeText={onChangeText} autoFocus placeholder={placeholder} placeholderTextColor={color.ink3} style={s.searchInput} autoCorrect={false} accessibilityLabel={placeholder} />
      ) : (
        <Pressable onPress={onActivate} style={{ flex: 1, justifyContent: 'center', minHeight: 44 }} accessibilityRole="button" accessibilityLabel={placeholder}>
          <Text style={s.searchHint} numberOfLines={1}>{placeholder}</Text>
        </Pressable>
      )}
      {active ? <IconButton name="close" label="Cancel search" onPress={onCancel} /> : children}
    </View>
  );
}

export const IconButton = ({ name, label, onPress, tint = color.ink }) => (
  <Press onPress={onPress} hitSlop={8} scale={0.85} style={s.iconButton} accessibilityRole="button" accessibilityLabel={label}>
    <Icon name={name} size={22} color={tint} />
  </Press>
);

export const CircleButton = ({ name, label, onPress }) => (
  <Press onPress={onPress} hitSlop={6} scale={0.88} style={s.circleButton} accessibilityRole="button" accessibilityLabel={label}>
    <Icon name={name} size={20} color={color.ink} />
  </Press>
);

export function Page({ children }) {
  const insets = useSafeAreaInsets();
  return (
    // The tab bar floats over the page, so the last card has to be able to scroll clear of it.
    <ScrollView style={s.page} contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 136 }} keyboardShouldPersistTaps="handled">
      <View style={s.pageInner}>{children}</View>
    </ScrollView>
  );
}

export const IconCircle = ({ name, size = 38, tint = color.ink, bg = color.field }) => (
  <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
    <Icon name={name} size={size * 0.46} color={tint} />
  </View>
);

export const CategoryIcon = ({ category, size = 38 }) => <IconCircle name={category?.icon ?? 'pricetag'} size={size} />;

export function useCategoryMap() {
  const { db, version } = useApp();
  return useMemo(() => new Map(getCategories(db).map((c) => [c.name, c])), [db, version]); // eslint-disable-line react-hooks/exhaustive-deps
}

// With an icon, the title sits over a rule, like a message.
// rows: for a card that ends in a list. The rows bring their own padding, so the card takes off as much.
export const Card = ({ children, style, title, action, icon, meta, rows }) => (
  <View style={[s.card, rows && (title ? s.cardRows : s.cardOnlyRows), style]}>
    {icon ? (
      <View style={s.messageHead}>
        <IconCircle name={icon} size={30} />
        <Text style={s.messageTitle} numberOfLines={1}>{title}</Text>
        {meta ? <Text style={s.muted}>{meta}</Text> : null}
      </View>
    ) : title ? (
      <View style={[s.cardHead, rows && { marginBottom: 0 }]}>
        <Text style={s.cardTitle}>{title}</Text>
        {action}
      </View>
    ) : null}
    {children}
  </View>
);

export function MonthPager({ month, onChange, subtitle }) {
  return (
    <View style={s.pager}>
      <CircleButton name="chevron-back" label="Previous month" onPress={() => onChange(shiftMonth(month, -1))} />
      <View style={{ alignItems: 'center' }}>
        <Text style={s.pagerTitle}>{monthName(month)}</Text>
        {subtitle ? <Text style={s.caps}>{subtitle}</Text> : null}
      </View>
      <CircleButton name="chevron-forward" label="Next month" onPress={() => onChange(shiftMonth(month, 1))} />
    </View>
  );
}

export const Caps = ({ children, style }) => <Text style={[s.caps, style]}>{children}</Text>;
export const Muted = ({ children, style, ...rest }) => <Text style={[s.muted, style]} {...rest}>{children}</Text>;
export const Body = ({ children, style, ...rest }) => <Text style={[s.body, style]} {...rest}>{children}</Text>;

// "3.474.354 kr." with the figure large and the cents and unit small.
export function BigAmount({ text, size = 30, tint = color.ink, style }) {
  const parts = /^([-+−]?[\d.\s]*\d)(,\d+)?\s*(.*)$/.exec(text);
  const small = { fontSize: Math.round(size * 0.55), fontFamily: fonts.w500, letterSpacing: 0 };
  return (
    <Text style={[{ fontSize: size, fontFamily: fonts.w600, letterSpacing: -0.8, color: tint, fontVariant: ['tabular-nums'] }, style]} numberOfLines={1} adjustsFontSizeToFit>
      {parts ? parts[1] : text}
      {parts ? <Text style={small}>{parts[2] ?? ''} {parts[3]}</Text> : null}
    </Text>
  );
}

// items: [label, value, tone?, key?]. The key figure is the one the row is about, drawn larger.
export function Stats({ items }) {
  return (
    <View style={[s.card, s.stats]}>
      {items.map(([label, value, tone, key], i) => (
        <View key={label} style={[s.stat, i > 0 && s.statLine, key && s.statKeyColumn]}>
          <Text style={[s.caps, key && { color: color.ink }]} numberOfLines={1}>{label}</Text>
          <Text style={[key ? s.statKey : s.statValue, tone ? { color: tone } : key && { color: color.accent }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
        </View>
      ))}
    </View>
  );
}

export function Row({ title, subtitle, left, right, onPress, last }) {
  const Wrap = onPress ? Press : View;
  return (
    <Wrap {...(onPress ? { onPress, feel: 'select', scale: 0.98 } : null)} accessibilityRole={onPress ? 'button' : undefined} style={[s.row, !last && s.rowLine]}>
      {left}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.rowTitle} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={s.muted} numberOfLines={2}>{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-forward" size={18} color={color.ink3} /> : null)}
    </Wrap>
  );
}

const DOT = { bad: color.bad, warn: color.warn, good: color.good };

export function Note({ tone, children }) {
  return (
    <View style={s.note}>
      <View style={[s.dot, { backgroundColor: DOT[tone] ?? color.ink3 }]} />
      <Text style={[s.body, { flex: 1 }, (tone === 'bad' || tone === 'warn') && { color: DOT[tone] }]}>{children}</Text>
    </View>
  );
}

// For the things that need doing something about.
export function AlertCard({ title, children, onPress }) {
  const Wrap = onPress ? Press : View;
  return (
    <Wrap {...(onPress ? { onPress, scale: 0.98 } : null)} accessibilityRole={onPress ? 'button' : undefined} style={s.alert}>
      <Gradient diagonal stops={[[0, color.peach], [1, color.cream]]} />
      <View style={s.alertHead}>
        <Text style={s.alertTitle}>{title}</Text>
        {onPress ? <Icon name="arrow-forward" size={24} color={color.rustDeep} /> : null}
      </View>
      {typeof children === 'string' ? <Text style={s.alertText}>{children}</Text> : children}
    </Wrap>
  );
}
export const AlertLine = ({ children }) => <Text style={s.alertText}>{children}</Text>;

// rows: [[label, value, onPress?], ...]
// note: a small grey line under the title, like the reference numbers on a bank text.
export function Receipt({ title, note, amount, rows, children }) {
  return (
    <View style={s.card}>
      <View style={s.receiptHead}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.receiptTitle} numberOfLines={2}>{title}</Text>
          {note ? <Text style={s.receiptNote} numberOfLines={2} selectable>{note}</Text> : null}
        </View>
        <Text style={s.receiptAmount} numberOfLines={1}>{amount}</Text>
      </View>
      <Svg width="100%" height={2} style={{ marginVertical: space.lg }}>
        <Line x1="0" x2="100%" y1="1" y2="1" stroke={color.ink3} strokeWidth={1.5} strokeDasharray="6 5" />
      </Svg>
      <View style={{ gap: space.md }}>
        {rows.map(([label, value, onPress]) => (
          <View key={label} style={s.receiptRow}>
            <Text style={s.receiptLabel} numberOfLines={1}>{label}</Text>
            <Press disabled={!onPress} onPress={onPress} feel="select" scale={0.97} style={{ flex: 1, transformOrigin: 'left' }} accessibilityRole={onPress ? 'button' : undefined}>
              <Text style={[s.body, onPress && { textDecorationLine: 'underline' }]} numberOfLines={2}>{value}</Text>
            </Press>
          </View>
        ))}
      </View>
      {children}
    </View>
  );
}

// A white box that says what is chosen and opens the choices.
export function SelectCard({ label, value, detail, onPress }) {
  return (
    <Press onPress={onPress} scale={0.98} style={s.select} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.selectLabel}>{label}</Text>
        <Text style={s.selectValue} numberOfLines={1}>{value}{detail ? <Text style={{ color: color.ink2, fontFamily: fonts.w400 }}> ({detail})</Text> : null}</Text>
      </View>
      <Icon name="chevron-expand" size={22} color={color.ink} />
    </Press>
  );
}

// A sheen down from the top edge, so the cards read as glossy plastic rather than flat colour.
const CARD_SHEEN = [[0, 'rgba(255,255,255,0.22)'], [0.5, 'rgba(255,255,255,0.04)'], [1, 'rgba(255,255,255,0)']];
// The ring around each card: its colour, softened.
const CARD_RINGS = { spending: 'rgba(20, 102, 107, 0.45)', savings: 'rgba(165, 67, 27, 0.45)', other: 'rgba(86, 108, 110, 0.4)' };
const CARD_TINTS = {
  spending: [[0, '#1F8079'], [0.55, '#14666B'], [1, '#0D4A5C']],
  savings: [[0, '#C2602B'], [0.55, '#A5431B'], [1, '#6F2A10']],
  other: [[0, '#8FA3A6'], [1, '#566C6E']],
};

// A wallet drawn as a bank card. Without a caption it's small enough for a list row.
export function WalletCard({ kind = 'spending', width = 46, caption }) {
  const big = width > 90;
  const radius = big ? 12 : 7;
  // A thin ring in the card's own colour, set a little apart from it.
  return (
    <View style={[s.walletRing, { borderColor: CARD_RINGS[kind] ?? CARD_RINGS.other, borderRadius: radius + 3 }]}>
      <View style={[s.walletCard, { width, height: width * 0.64, borderRadius: radius, padding: big ? 10 : 0 }]}>
        <Gradient diagonal stops={CARD_TINTS[kind] ?? CARD_TINTS.other} />
        {/* Light catching the top of the card. */}
        <Gradient stops={CARD_SHEEN} />
        {big ? <Text style={s.walletCardName}>Krona</Text> : null}
        {big ? <View style={[s.walletChip, { top: width * 0.64 * 0.42 }]} /> : null}
        {caption ? <Text style={s.walletCardCaption} numberOfLines={1}>{caption}</Text> : null}
      </View>
    </View>
  );
}

const BUTTONS = {
  primary: { bg: color.ink, ink: '#fff' },
  secondary: { bg: color.field, ink: color.ink },
  // Secondary, for straight on the page: there the field colour would disappear.
  onPage: { bg: color.control, ink: color.ink },
  danger: { bg: color.bad, ink: '#fff' },
  quiet: { bg: 'transparent', ink: color.ink2 },
};

export function Button({ title, onPress, kind = 'primary', disabled }) {
  const look = BUTTONS[kind];
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      feel={kind === 'danger' ? 'firm' : 'tap'}
      scale={0.97}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      style={[s.button, { backgroundColor: look.bg, opacity: disabled ? 0.4 : 1 }]}
    >
      <Text style={[s.buttonText, { color: look.ink }]}>{title}</Text>
    </Press>
  );
}

// quiet: for a link repeated on every row of a list.
export const LinkButton = ({ title, onPress, tone, quiet }) => (
  <Press onPress={onPress} hitSlop={10} feel="select" scale={0.94} accessibilityRole="button">
    <Text style={[s.link, quiet && s.linkQuiet, tone && { color: tone }]}>{title}</Text>
  </Press>
);

export function Chip({ label, icon, on, onPress, even, tight }) {
  return (
    <Press onPress={onPress} feel="select" scale={0.94} accessibilityRole="button" accessibilityLabel={label || icon} accessibilityState={{ selected: !!on }} style={[s.chip, even && s.chipEven, tight && s.chipTight, on && s.chipOn]}>
      {icon ? <Icon name={icon} size={14} color={on ? color.card : color.ink2} /> : null}
      {label ? <Text style={[s.chipText, tight && { fontSize: 13 }, on && s.chipTextOn]} numberOfLines={1}>{label}</Text> : null}
    </Press>
  );
}

// All on one line, sliding sideways on a phone too narrow for them.
export const ChipLine = ({ children }) => (
  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={s.chipLine}>
    {Children.map(children, (c) => (isValidElement(c) ? cloneElement(c, { tight: true }) : c))}
  </ScrollView>
);

// even: a few options sharing the row in equal parts, like a segmented control.
export const Chips = ({ children, even }) => (
  <View style={[s.chips, even && { flexWrap: 'nowrap' }]}>
    {even ? Children.map(children, (c) => (isValidElement(c) ? cloneElement(c, { even: true }) : c)) : children}
  </View>
);

export function Field({ label, style, ...props }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={s.fieldLabel}>{label}</Text> : null}
      <TextInput placeholderTextColor={color.ink3} style={[s.input, style]} {...props} />
    </View>
  );
}

// Takes and reports minor units. Dots appear as you type, the way amounts are written in Iceland.
export function AmountField({ label, value, onChange, currency = 'ISK', autoFocus }) {
  const show = (minor) => {
    if (!minor) return '';
    const whole = Math.abs(minor) / 100;
    return currency === 'ISK' ? String(Math.round(whole)).replace(/\B(?=(\d{3})+$)/g, '.') : String(whole).replace('.', ',');
  };
  const [text, setText] = useState(show(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if ((parseAmount(text) ?? 0) !== (value ?? 0)) setText(show(value));
  }
  const edit = (next) => {
    const clean = currency === 'ISK' ? next.replace(/\D/g, '').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+$)/g, '.') : next.replace(/[^\d,.]/g, '');
    setText(clean);
    onChange(Math.abs(parseAmount(clean) ?? 0));
  };
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={s.fieldLabel}>{label}</Text> : null}
      <View style={s.amountWrap}>
        <TextInput
          value={text}
          onChangeText={edit}
          keyboardType={currency === 'ISK' ? 'number-pad' : 'decimal-pad'}
          placeholder="0"
          placeholderTextColor={color.ink3}
          style={s.amountInput}
          autoFocus={autoFocus}
          accessibilityLabel={label ?? 'Amount'}
        />
        <Text style={s.amountUnit}>{currency === 'ISK' ? 'kr.' : currency}</Text>
      </View>
    </View>
  );
}

// Takes either 2026-11-02 or 02.11.2026. onChange only fires with a real date.
export function DateField({ label, value, onChange }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  const edit = (next) => {
    setText(next);
    const parsed = parseDate(next);
    if (parsed) onChange(parsed);
  };
  const step = (days) => onChange(addDays(value, days));
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={s.fieldLabel}>{label}</Text> : null}
      <View style={s.dateRow}>
        <CircleButton name="chevron-back" label="Previous day" onPress={() => step(-1)} />
        <TextInput value={text} onChangeText={edit} style={[s.input, { flex: 1, textAlign: 'center' }]} accessibilityLabel={label ?? 'Date'} />
        <CircleButton name="chevron-forward" label="Next day" onPress={() => step(1)} />
      </View>
    </View>
  );
}

// Picks a month to aim for, from this month on: quick jumps, a year to step through and a grid of months.
// Reports the month's last day, so a goal set for July means by the end of July.
const JUMPS = [[6, '6 months'], [12, '1 year'], [24, '2 years'], [60, '5 years']];
const ROWS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]];
export function MonthField({ value, onChange, today }) {
  const now = monthOf(today);
  const picked = monthOf(value);
  const [year, setYear] = useState(Number(picked.slice(0, 4)));
  const pick = (month) => { setYear(Number(month.slice(0, 4))); onChange(lastDay(month)); };
  const away = (Number(picked.slice(0, 4)) - Number(now.slice(0, 4))) * 12 + Number(picked.slice(5, 7)) - Number(now.slice(5, 7));
  const awayText = away <= 0 ? 'This month'
    : away < 12 ? `${away} month${away === 1 ? '' : 's'} away`
      : `${Math.floor(away / 12)} year${away >= 24 ? 's' : ''}${away % 12 ? ` ${away % 12} month${away % 12 === 1 ? '' : 's'}` : ''} away`;
  const minYear = Number(now.slice(0, 4));
  return (
    <View style={s.monthBox}>
      <View style={s.monthHead}>
        <Text style={s.monthBig}>{monthName(picked)}</Text>
        <Text style={s.muted}>{awayText}</Text>
      </View>
      <Chips even>
        {JUMPS.map(([n, label]) => <Chip key={n} label={label} on={picked === shiftMonth(now, n)} onPress={() => pick(shiftMonth(now, n))} />)}
      </Chips>
      <View style={s.yearRow}>
        <Press feel="select" scale={0.88} disabled={year <= minYear} onPress={() => setYear(year - 1)} style={[s.yearButton, year <= minYear && { opacity: 0.3 }]} accessibilityRole="button" accessibilityLabel="Previous year">
          <Icon name="chevron-back" size={20} color={color.ink} />
        </Press>
        <Text style={s.yearText}>{year}</Text>
        <Press feel="select" scale={0.88} onPress={() => setYear(year + 1)} style={s.yearButton} accessibilityRole="button" accessibilityLabel="Next year">
          <Icon name="chevron-forward" size={20} color={color.ink} />
        </Press>
      </View>
      {ROWS.map((row) => (
        <View key={row[0]} style={s.monthRow}>
          {row.map((m) => {
            const month = `${year}-${String(m).padStart(2, '0')}`;
            const past = month < now;
            const on = month === picked;
            return (
              <Press
                key={m}
                feel={null}
                scale={0.92}
                disabled={past}
                onPress={() => { haptic.select(); pick(month); }}
                style={[s.monthCell, month === now && s.monthNow, on && s.monthOn, past && { opacity: 0.3 }]}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: past }}
                accessibilityLabel={monthName(month)}
              >
                <Text style={[s.monthText, on && s.monthTextOn]}>{monthShort(month)}</Text>
              </Press>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function Empty({ title, text, children }) {
  return (
    <View style={[s.card, { gap: 8 }]}>
      <Text style={s.emptyTitle}>{title}</Text>
      {text ? <Text style={s.body}>{text}</Text> : null}
      {children}
    </View>
  );
}

// mark: a second figure to read the bar against, drawn as an upright line across it.
export function Meter({ value, max, tint = color.accent, height = 10, mark }) {
  const share = (v) => (max > 0 ? Math.min(1, Math.max(0, v / max)) : 0);
  const pct = share(value);
  if (mark !== undefined) {
    return (
      <View>
        <Meter value={value} max={max} tint={tint} height={height} />
        <View style={[s.mark, { left: `${share(mark) * 100}%`, height: height + 8 }]} />
      </View>
    );
  }
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: color.field, overflow: 'hidden' }}>
      <View style={{ height, borderRadius: height / 2, width: `${pct * 100}%`, backgroundColor: tint }} />
    </View>
  );
}

// Parts of a whole in one bar. parts: [{ key, value, color }]
export function StackBar({ parts, height = 18, label }) {
  return (
    <View style={[s.stack, { height }]} accessible accessibilityRole="image" accessibilityLabel={label}>
      {parts.filter((p) => p.value > 0).map((p) => <View key={p.key} style={{ flexGrow: p.value, flexBasis: 0, minWidth: 3, borderRadius: 5, backgroundColor: p.color }} />)}
    </View>
  );
}

const s = StyleSheet.create({
  stack: { flexDirection: 'row', gap: 3 },
  // Edged in white, so it shows on the filled part of the bar as well as the empty part.
  mark: { position: 'absolute', top: -4, width: 5, marginLeft: -2.5, borderRadius: 2.5, backgroundColor: color.ink, borderWidth: 1, borderColor: color.card },
  header: { paddingHorizontal: space.lg, paddingBottom: space.md, backgroundColor: color.page },
  headerInner: { gap: space.sm, width: '100%', maxWidth: 560, alignSelf: 'center' },
  headerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: space.md },
  headerTitle: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  headerLabel: type.screenTitle,
  headerValue: { color: color.accent, fontFamily: fonts.w600, fontSize: 15, flexShrink: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48, borderBottomWidth: 1, borderBottomColor: color.line },
  searchHint: { fontFamily: fonts.w400, fontSize: 16, color: color.ink2 },
  searchInput: { flex: 1, fontFamily: fonts.w400, fontSize: 16, color: color.ink, minHeight: 44 },
  iconButton: { width: 34, height: 44, alignItems: 'center', justifyContent: 'center' },
  // Controls stay flat, so they don't compete with the cards for attention.
  circleButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: color.control, alignItems: 'center', justifyContent: 'center' },
  segments: { flexDirection: 'row', padding: space.xs, borderRadius: 999, backgroundColor: color.control },
  segment: { flex: 1, zIndex: 1, alignItems: 'center', paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: 999 },
  segmentOn: { backgroundColor: color.card, borderRadius: 999, boxShadow: '0px 2px 6px rgba(16, 41, 43, 0.14)' },
  segmentText: { color: color.ink2, fontSize: 14, fontFamily: fonts.w500 },
  segmentTextSmall: { fontSize: 13 }, // Four across: keeps "Remaining" off the edges of its pill.
  segmentTextOn: { color: color.ink, fontFamily: fonts.w600 },
  page: { flex: 1, backgroundColor: color.page },
  pageInner: { gap: space.lg, width: '100%', maxWidth: 560, alignSelf: 'center' },
  // A hairline edge keeps white cards crisp on the pale page, even where the shadow is faint.
  card: { backgroundColor: color.card, borderRadius: 24, padding: space.xl, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(16, 41, 43, 0.08)', ...cardShadow },
  cardRows: { paddingBottom: space.xl - space.md },
  cardOnlyRows: { paddingVertical: 2 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm, gap: space.md },
  cardTitle: { ...type.cardTitle, flexShrink: 1 },
  messageHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingBottom: space.md, marginBottom: space.md, borderBottomWidth: 2, borderBottomColor: color.line },
  messageTitle: { ...type.cardTitle, flex: 1 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pagerTitle: { fontSize: 18, fontFamily: fonts.w700, letterSpacing: -0.4, color: color.ink },
  caps: type.label,
  muted: type.muted,
  body: type.body,
  stats: { flexDirection: 'row', paddingVertical: space.lg, paddingHorizontal: space.xs },
  // Labels share a line and so do values: every value is as tall as the key one, whatever its size.
  stat: { flex: 1, gap: 2, alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: space.xs },
  statLine: { borderLeftWidth: 1, borderLeftColor: color.line },
  statValue: { ...type.stat, lineHeight: 28 },
  statKey: { ...type.statKey, lineHeight: 28 },
  statKeyColumn: { flex: 1.2 }, // Room for the bigger figure without cutting it off.
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  rowLine: { borderBottomWidth: 1, borderBottomColor: color.line },
  rowTitle: type.rowTitle,
  note: { flexDirection: 'row', gap: space.md },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 7 },
  alert: { ...cardShadow, borderRadius: 24, padding: space.xl, gap: space.sm, overflow: 'hidden' },
  alertHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  alertTitle: { flex: 1, fontSize: 18, fontFamily: fonts.w700, letterSpacing: -0.4, color: color.rustDeep },
  alertText: { fontFamily: fonts.w400, fontSize: 15, lineHeight: 21, color: color.rustDeep },
  receiptHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.md },
  receiptTitle: type.cardTitle,
  receiptNote: { fontFamily: fonts.w400, fontSize: 12, color: color.ink3, fontVariant: ['tabular-nums'] },
  receiptAmount: { ...type.cardTitle, fontVariant: ['tabular-nums'] },
  receiptRow: { flexDirection: 'row', gap: space.md },
  receiptLabel: { width: 84, fontFamily: fonts.w400, fontSize: 15, lineHeight: 21, color: color.ink2 },
  select: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: color.control, borderRadius: 20, paddingHorizontal: space.xl, paddingVertical: space.md },
  selectLabel: type.label,
  selectValue: { fontSize: 16, fontFamily: fonts.w600, letterSpacing: -0.2, color: color.ink },
  walletCard: { overflow: 'hidden', justifyContent: 'space-between', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.35)', boxShadow: '0px 2px 5px rgba(16, 41, 43, 0.18)' },
  walletRing: { borderWidth: 1.5, padding: 1.5 },
  walletChip: { position: 'absolute', left: 11, width: 20, height: 15, borderRadius: 4, backgroundColor: '#E9CB82', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(120, 90, 30, 0.5)' },
  walletCardName: { color: '#fff', fontSize: 15, fontFamily: fonts.w600, letterSpacing: -0.4 },
  walletCardCaption: { color: '#fff', fontSize: 13, fontFamily: fonts.w600, alignSelf: 'flex-end' },
  button: { minHeight: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontFamily: fonts.w600, letterSpacing: -0.2 },
  link: { fontSize: 14.5, fontFamily: fonts.w600, color: color.accent },
  linkQuiet: { fontSize: 13, fontFamily: fonts.w500 },
  chipLine: { flexGrow: 1, gap: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // A white chip with an edge shows up both on a card and on the page; the chosen one fills with teal.
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, minHeight: 36, borderRadius: 999, backgroundColor: color.card, borderWidth: 1.5, borderColor: color.line, maxWidth: '100%' },
  chipOn: { backgroundColor: color.accent, borderColor: color.accent },
  chipEven: { flex: 1, justifyContent: 'center', paddingHorizontal: 6 },
  chipTight: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 9 },
  chipText: { fontSize: 13.5, fontFamily: fonts.w500, color: color.ink, flexShrink: 1 },
  chipTextOn: { color: color.card, fontFamily: fonts.w600 },
  fieldLabel: { fontFamily: fonts.w400, fontSize: 13, color: color.ink2 },
  input: { backgroundColor: color.card, borderRadius: 16, paddingHorizontal: 14, minHeight: 50, fontFamily: fonts.w400, fontSize: 16, color: color.ink },
  amountWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: color.card, borderRadius: 16, paddingHorizontal: 14, minHeight: 60 },
  amountInput: { flex: 1, minWidth: 0, fontSize: 26, fontFamily: fonts.w600, letterSpacing: -0.6, color: color.ink, paddingVertical: 8 },
  amountUnit: { fontFamily: fonts.w400, fontSize: 16, color: color.ink2, marginLeft: 8 },
  monthBox: { gap: space.md, backgroundColor: color.card, borderRadius: 20, padding: space.lg, ...softShadow },
  monthHead: { alignItems: 'center', gap: 2 },
  monthBig: { fontFamily: fonts.w600, fontSize: 22, color: color.ink },
  yearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  yearButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: color.field, alignItems: 'center', justifyContent: 'center' },
  yearText: { fontFamily: fonts.w600, fontSize: 17, color: color.ink },
  monthRow: { flexDirection: 'row', gap: space.sm, marginTop: -space.xs },
  monthCell: { flex: 1, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: color.field, borderWidth: 1.5, borderColor: color.field },
  monthNow: { borderColor: color.ink3 },
  monthOn: { backgroundColor: color.accent, borderColor: color.accent },
  monthText: { fontFamily: fonts.w500, fontSize: 14, color: color.ink },
  monthTextOn: { color: color.card, fontFamily: fonts.w600 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  emptyTitle: { fontSize: 20, fontFamily: fonts.w700, letterSpacing: -0.5, color: color.ink },
});
