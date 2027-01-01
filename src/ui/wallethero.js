import { BlurTargetView, BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Fragment, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, Pattern, Rect, Stop } from 'react-native-svg';
import { BigAmount, Gradient, Icon } from './kit.js';
import { haptic, prefersReducedMotion, Press, SPRING } from './motion.js';
import { useRevealed } from './ready.js';
import { color, fonts } from './theme.js';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const native = Platform.OS !== 'web';
const RIPPLE = 200;

// The glass is jelly. Move a finger on it and it leans after you and wobbles; let go, or just tap it,
// and it jiggles back into shape. Holding still does nothing. A scroll can always take over from it.
const clamp = (v) => Math.max(-1, Math.min(1, v));
const FOLLOW = { damping: 7, stiffness: 300, mass: 0.7 }; // Trails the finger, a little wobbly.
const SETTLE = { damping: 3.2, stiffness: 170, mass: 0.9 }; // A long, springy jiggle back.
function useJelly() {
  const [wobble] = useState(() => new Animated.Value(0));
  const [lean] = useState(() => new Animated.Value(0));
  const touch = useRef({ x: 0, y: 0, lastX: 0, lastY: 0 });
  const spring = (v, toValue, config, velocity = 0) => Animated.spring(v, { toValue, velocity, ...config, useNativeDriver: native });
  // A flick of energy into the jelly: it bulges and settles, however long the touch was.
  const kick = (strength) => spring(wobble, 0, SETTLE, strength).start();
  const letGo = () => {
    haptic.select();
    kick(7);
    spring(lean, 0, SETTLE).start();
  };
  const handlers = prefersReducedMotion() ? {} : {
    onStartShouldSetResponder: () => true,
    onResponderTerminationRequest: () => true,
    onResponderGrant: (e) => {
      const { pageX, pageY } = e.nativeEvent;
      touch.current = { x: pageX, y: pageY, lastX: pageX, lastY: pageY };
    },
    onResponderMove: (e) => {
      const { pageX, pageY } = e.nativeEvent;
      const t = touch.current;
      // It leans the way you drag, and every movement shakes it a little more.
      spring(lean, clamp((pageX - t.x) / 70), FOLLOW).start();
      const moved = Math.hypot(pageX - t.lastX, pageY - t.lastY);
      if (moved > 2) kick(Math.min(10, moved * 0.6) * (pageY < t.lastY ? -1 : 1));
      t.lastX = pageX;
      t.lastY = pageY;
    },
    onResponderRelease: letGo,
    onResponderTerminate: letGo,
  };
  const jelly = [
    { translateX: lean.interpolate({ inputRange: [-1, 1], outputRange: [-8, 8] }) },
    { skewX: lean.interpolate({ inputRange: [-1, 1], outputRange: ['-7deg', '7deg'] }) },
    { scaleX: wobble.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.96, 1, 1.05], extrapolate: 'clamp' }) },
    { scaleY: wobble.interpolate({ inputRange: [-1, 0, 1], outputRange: [1.05, 1, 0.9], extrapolate: 'clamp' }) },
  ];
  return { handlers, jelly };
}

const OVERHANG = 24;
// How much frost sits under Liquid Glass (0–100). Was 35, which read as too much on first load.
const FROST_ON_GLASS = 18;
// A sheen across the top of the glass, fading out towards the bottom.
const SHEEN = [[0, 'rgba(255,255,255,0.30)'], [0.45, 'rgba(255,255,255,0.08)'], [1, 'rgba(255,255,255,0)']];

// Apple's Liquid Glass on iOS 26 and later; a frosted blur everywhere else.
const LIQUID = (() => {
  try {
    return Platform.OS === 'ios' && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  } catch {
    return false;
  }
})();

// One pane of tinted glass over the wallet. target is the view it blurs (Android needs it named).
// Pressable glass sinks a little, lights up, and sends a ripple of light out from under the finger.
function Glass({ target, style, children, onPress, playful, ...rest }) {
  const [press] = useState(() => new Animated.Value(0));
  const fun = useJelly();
  const [wave] = useState(() => new Animated.Value(1));
  const [spot, setSpot] = useState(null);
  const revealed = useRevealed();
  // Keyed so the native blur and glass are made afresh when the app is revealed (see ready.js).
  const layers = (
    <Fragment key={revealed ? 'shown' : 'waiting'}>
      {/* A frost first, so the leather turns to a soft glow behind the figures. Under Liquid Glass it's
          kept light: iOS draws a fresh blur heavier than one that's been on screen a while, and this
          matches the settled look from the start. */}
      <BlurView style={StyleSheet.absoluteFill} intensity={LIQUID ? FROST_ON_GLASS : 68} tint="dark" blurTarget={target} blurMethod="dimezisBlurViewSdk31Plus" />
      {LIQUID ? (
        <GlassView style={[StyleSheet.absoluteFill, { borderRadius: 22 }]} glassEffectStyle="regular" tintColor="rgba(111, 42, 16, 0.40)" />
      ) : <View style={[StyleSheet.absoluteFill, s.tint]} />}
      <View style={[StyleSheet.absoluteFill, s.frost]} />
      <Gradient stops={SHEEN} />
    </Fragment>
  );
  if (playful) {
    return (
      <Animated.View {...rest} {...fun.handlers} style={{ flex: 1, transform: fun.jelly }}>
        <View style={[s.glass, style]}>
          {layers}
          {children}
        </View>
      </Animated.View>
    );
  }
  if (!onPress) return <View style={[s.glass, style]} {...rest}>{layers}{children}</View>;

  const calm = prefersReducedMotion();
  const to = (value) => Animated.spring(press, { toValue: value, ...SPRING, useNativeDriver: native }).start();
  const pressIn = (e) => {
    to(1);
    if (calm) return;
    const { locationX, locationY } = e.nativeEvent;
    setSpot({ x: locationX ?? 0, y: locationY ?? 0 });
    wave.setValue(0);
    Animated.timing(wave, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  };
  return (
    <AnimatedPressable
      {...rest}
      onPress={(e) => { haptic.select(); onPress(e); }}
      onPressIn={pressIn}
      onPressOut={() => to(0)}
      style={[s.glass, style, { transform: [{ scale: press.interpolate({ inputRange: [0, 1], outputRange: [1, calm ? 1 : 0.93] }) }] }]}
    >
      {layers}
      {/* The pane brightens while held, as if the light caught it. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, s.glow, { opacity: press }]} />
      {spot ? (
        <Animated.View
          pointerEvents="none"
          style={[s.ripple, {
            left: spot.x - RIPPLE / 2,
            top: spot.y - RIPPLE / 2,
            opacity: wave.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
            transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [0.1, 1] }) }],
          }]}
        />
      ) : null}
      <Animated.View style={{ transform: [{ scale: press.interpolate({ inputRange: [0, 1], outputRange: [1, calm ? 1 : 0.86] }) }] }}>
        {children}
      </Animated.View>
    </AnimatedPressable>
  );
}

// The top edge of the pocket, dipping in the middle so the card shows.
function pocketEdge(w, y) {
  const c = w / 2;
  return `H${c - 78}C${c - 58} ${y} ${c - 58} ${y + 22} ${c - 36} ${y + 22}H${c + 36}C${c + 58} ${y + 22} ${c + 58} ${y} ${c + 78} ${y}H${w - 16}`;
}

// The pocket's outline, its top edge at y.
const pocket = (w, h, y) => `M0 ${y + 16}Q0 ${y} 16 ${y}${pocketEdge(w, y)}Q${w} ${y} ${w} ${y + 16}V${h - 26}Q${w} ${h} ${w - 26} ${h}H26Q0 ${h} 0 ${h - 26}Z`;

// A leather wallet holding a Krona card, with the balance on a panel hanging over its lower edge.
export function WalletHero({ label, amount, onAdd, onSwitch, switchLabel = 'Choose wallet', switchIcon = 'chevron-expand' }) {
  const { width } = useWindowDimensions();
  const w = Math.min(width, 592) - 32;
  // Tall enough to read as a wallet, short enough that the month's figures still show on the first screen.
  const h = Math.round(Math.min(w * 0.58, 260));
  const y = Math.round(h * 0.34);
  const target = useRef(null);
  return (
    <View style={{ width: w, height: h + OVERHANG, alignSelf: 'center' }}>
      <BlurTargetView ref={target} style={{ width: w, height: h + OVERHANG }}>
      <Svg width={w} height={h}>
        <Defs>
          {/* Leather: darker towards the bottom, as if lit from above. */}
          <LinearGradient id="heroLeather" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#86391A" />
            <Stop offset="1" stopColor="#57200B" />
          </LinearGradient>
          <LinearGradient id="heroPocket" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#BC5622" />
            <Stop offset="0.55" stopColor="#9C421A" />
            <Stop offset="1" stopColor="#7A3114" />
          </LinearGradient>
          <LinearGradient id="heroSheen" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.16} />
            <Stop offset="0.35" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id="heroCard" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#F8F9F9" />
            <Stop offset="1" stopColor="#CDD4D6" />
          </LinearGradient>
          <LinearGradient id="heroCardBack" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#1F8079" />
            <Stop offset="1" stopColor="#0D4A5C" />
          </LinearGradient>
          <LinearGradient id="heroChip" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#F3DA97" />
            <Stop offset="1" stopColor="#C49A45" />
          </LinearGradient>
          {/* Pebbled grain: tiny dents and the odd catch of light, too small to read as a pattern. */}
          <Pattern id="heroGrain" width="9" height="9" patternUnits="userSpaceOnUse">
            <Circle cx="2" cy="2" r="0.8" fill="#000" fillOpacity={0.14} />
            <Circle cx="6.5" cy="4.6" r="0.9" fill="#000" fillOpacity={0.11} />
            <Circle cx="3.4" cy="7.4" r="0.7" fill="#000" fillOpacity={0.13} />
            <Circle cx="7.4" cy="1.2" r="0.6" fill="#fff" fillOpacity={0.07} />
          </Pattern>
        </Defs>
        {/* The back of the wallet, stitched round its edge. */}
        <Rect width={w} height={h} rx={26} fill="url(#heroLeather)" />
        <Rect width={w} height={h} rx={26} fill="url(#heroGrain)" />
        <Rect x={7} y={7} width={w - 14} height={h - 14} rx={20} fill="none" stroke="#fff" strokeOpacity={0.26} strokeWidth={1} strokeDasharray="4 3.5" />
        {/* Two cards: a teal one tucked behind, the Krona card in front with its chip. */}
        <Rect x={24} y={6} width={w - 48} height={h * 0.6} rx={14} fill="url(#heroCardBack)" />
        <Rect x={14} y={15} width={w - 28} height={h * 0.6} rx={16} fill="url(#heroCard)" stroke="#000" strokeOpacity={0.06} />
        <Rect x={w - 82} y={26} width={34} height={25} rx={6} fill="url(#heroChip)" />
        <G stroke="#9C7A33" strokeOpacity={0.7} strokeWidth={0.8} fill="none">
          <Path d={`M${w - 82} 38.5H${w - 48}M${w - 70.5} 26V51M${w - 59.5} 26V51`} />
        </G>
        <G stroke={color.ink} strokeOpacity={0.35} strokeWidth={1.6} strokeLinecap="round" fill="none">
          <Path d={`M${w - 38} 33.5Q${w - 35} 38.5 ${w - 38} 43.5`} />
          <Path d={`M${w - 33} 30.5Q${w - 28.5} 38.5 ${w - 33} 46.5`} />
          <Path d={`M${w - 28} 27.5Q${w - 22} 38.5 ${w - 28} 49.5`} />
        </G>
        {/* The pocket: a soft shadow on the card above it, then the leather, grain, sheen and stitching. */}
        <Path d={pocket(w, h, y - 3)} fill="#2A0C04" fillOpacity={0.22} />
        <Path d={pocket(w, h, y)} fill="url(#heroPocket)" />
        <Path d={pocket(w, h, y)} fill="url(#heroGrain)" />
        <Path d={pocket(w, h, y)} fill="url(#heroSheen)" />
        <Path d={`M16 ${y + 0.8}${pocketEdge(w, y + 0.8)}`} fill="none" stroke="#fff" strokeOpacity={0.22} strokeWidth={1.2} />
        <Path d={`M16 ${y + 6}${pocketEdge(w, y + 6)}`} fill="none" stroke="#fff" strokeOpacity={0.34} strokeWidth={1} strokeDasharray="4 3.5" />
        <Path d={`M7 ${y + 14}V${h - 27}Q7 ${h - 7} 27 ${h - 7}H${w - 27}Q${w - 7} ${h - 7} ${w - 7} ${h - 27}V${y + 14}`} fill="none" stroke="#fff" strokeOpacity={0.26} strokeWidth={1} strokeDasharray="4 3.5" />
      </Svg>
      <Text style={s.wordmark}>Krona</Text>
      </BlurTargetView>
      <View style={s.panel}>
        <Glass target={target} playful style={[s.block, { flex: 1 }]}>
          <Text style={s.label} numberOfLines={1}>{label}</Text>
          <View style={s.amountRow}>
            <View style={{ flexShrink: 1 }}><BigAmount text={amount} size={28} tint="#fff" /></View>
            <Press onPress={onAdd} hitSlop={8} scale={0.8} style={s.add} accessibilityRole="button" accessibilityLabel="Add transaction">
              <Icon name="add" size={20} color="#fff" />
            </Press>
          </View>
        </Glass>
        <Glass target={target} onPress={onSwitch} style={[s.block, s.switch]} accessibilityRole="button" accessibilityLabel={switchLabel}>
          <Icon name={switchIcon} size={26} color="#fff" />
        </Glass>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wordmark: { position: 'absolute', left: 30, top: 25, fontSize: 30, fontFamily: fonts.w700, letterSpacing: -1.2, color: color.ink },
  panel: { position: 'absolute', left: 14, right: 14, bottom: 0, height: 86, flexDirection: 'row', gap: 6 },
  glass: {
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    boxShadow: '0px 10px 24px rgba(60, 22, 8, 0.28), inset 0px 1px 0px rgba(255,255,255,0.35)',
  },
  // Warms the blur so the glass reads as part of the leather, even over the light page below.
  tint: { backgroundColor: 'rgba(122, 50, 22, 0.42)' },
  // A milky layer over the blur: the frosted part of frosted glass.
  frost: { backgroundColor: 'rgba(255, 236, 226, 0.06)' },
  glow: { backgroundColor: 'rgba(255, 240, 230, 0.16)' },
  ripple: { position: 'absolute', width: RIPPLE, height: RIPPLE, borderRadius: RIPPLE / 2, backgroundColor: 'rgba(255, 245, 238, 0.45)' },
  block: { paddingHorizontal: 16, paddingTop: 11 },
  switch: { width: 68, paddingHorizontal: 0, paddingTop: 0, alignItems: 'center', justifyContent: 'center' },
  label: { color: '#fff', textShadowColor: 'rgba(0,0,0,0.25)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 2, fontSize: 16, fontFamily: fonts.w600, letterSpacing: -0.2 },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  add: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.22)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center' },
});
