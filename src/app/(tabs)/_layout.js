import { BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import { Fragment } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AutoSync } from '../../ui/autosync.js';
import { Icon } from '../../ui/kit.js';
import { FadeIn, Press, Slider } from '../../ui/motion.js';
import { useRevealed } from '../../ui/ready.js';
import { color, fonts, softShadow } from '../../ui/theme.js';

const ITEMS = {
  index: ['Overview', 'home-outline', 'home'],
  budget: ['Budget', 'calculator-outline', 'calculator'],
  analytics: ['Analytics', 'stats-chart-outline', 'stats-chart'],
  wallets: ['Wallets', 'wallet-outline', 'wallet'],
};

// Frosted glass behind the bar so the page scrolling underneath blurs out instead of reading through.
// Android can't blur without a named target, so it gets solid white there.
function Frost({ dark }) {
  const revealed = useRevealed();
  if (Platform.OS === 'android') return null;
  return (
    // Drawn afresh once the app is revealed; see ready.js.
    <Fragment key={revealed ? 'shown' : 'waiting'}>
      <BlurView style={StyleSheet.absoluteFill} intensity={78} tint={dark ? 'dark' : 'light'} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(16,41,43,0.82)' : 'rgba(255,255,255,0.66)' }]} />
    </Fragment>
  );
}

// Four tabs in a floating pill, with Tools in its own circle beside them.
function FloatingTabBar({ state, navigateToTab }) {
  const insets = useSafeAreaInsets();
  // On wide screens the bar stays as wide as the page content, centred.
  const { width } = useWindowDimensions();
  const barWidth = Math.min(width - 32, 560); // The same edges as the cards above it.
  const routes = state.routes.map((route, i) => ({ route, on: state.index === i }));
  const tools = routes.find((r) => r.route.name === 'tools');
  const tabs = routes.filter((r) => ITEMS[r.route.name]);
  return (
    // It slides up from below as the app opens. No fade: the frosted glass inside wouldn't draw.
    <FadeIn intro fade={false} distance={120} duration={560} delay={200} style={[s.bar, { bottom: insets.bottom + 8, width: barWidth, left: (width - barWidth) / 2 }]} accessibilityRole="tablist" pointerEvents="box-none">
      <View style={s.pill}>
        <Frost />
        <Slider count={tabs.length} index={tabs.findIndex((r) => r.on)} inset={4} style={s.itemOn} />
        {tabs.map(({ route, on }) => {
          const [label, outline, solid] = ITEMS[route.name];
          return (
            <Press
              key={route.key}
              feel="select"
              scale={0.92}
              onPress={() => { if (!on) navigateToTab(route.key); }}
              style={s.item}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={label}
            >
              <Icon name={on ? solid : outline} size={21} color={color.ink} />
              <Text style={[s.label, on && s.labelOn]} numberOfLines={1}>{label}</Text>
            </Press>
          );
        })}
      </View>
      {tools ? (
        <Press
          feel="select"
          scale={0.9}
          onPress={() => { if (!tools.on) navigateToTab(tools.route.key); }}
          style={[s.circle, tools.on && s.circleOn]}
          accessibilityRole="tab"
          accessibilityState={{ selected: tools.on }}
          accessibilityLabel="Tools"
        >
          <Frost dark={tools.on} />
          {/* Not the sliders icon: that one means Filter on Overview. */}
          <Icon name={tools.on ? 'construct' : 'construct-outline'} size={21} color={tools.on ? '#fff' : color.ink} />
          <Text style={[s.label, tools.on && s.labelOn, tools.on && { color: '#fff' }]} numberOfLines={1}>Tools</Text>
        </Press>
      ) : null}
    </FadeIn>
  );
}

export default function TabsLayout() {
  return (
    <>
    <AutoSync />
    <Tabs tabBar={(props) => <FloatingTabBar {...props} />} screenOptions={{ headerShown: false, animation: 'shift', lazy: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="budget" />
      <Tabs.Screen name="analytics" />
      <Tabs.Screen name="wallets" />
      <Tabs.Screen name="tools" />
    </Tabs>
    </>
  );
}

const SOLID = Platform.OS === 'android' ? color.card : 'transparent';

const s = StyleSheet.create({
  bar: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 8 },
  pill: { flex: 1, flexDirection: 'row', padding: 4, borderRadius: 34, overflow: 'hidden', backgroundColor: SOLID, ...softShadow },
  item: { flex: 1, zIndex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 56, borderRadius: 30 },
  itemOn: { backgroundColor: color.field, borderRadius: 30 },
  label: { fontSize: 11, fontFamily: fonts.w500, color: color.ink },
  labelOn: { fontFamily: fonts.w600 },
  circle: { width: 64, height: 64, borderRadius: 32, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: SOLID, ...softShadow },
  circleOn: { backgroundColor: color.ink },
});
