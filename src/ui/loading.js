import { useEffect, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { prefersReducedMotion } from './motion.js';
import { color, fonts } from './theme.js';

const native = Platform.OS !== 'web';
// What's happening at each step, in order.
export const STEPS = ['Loading fonts and icons', 'Opening your data', 'Preparing your screens', 'Polishing the glass'];
// The little chart under the name: its columns rise and fall in turn while it works.
const COLUMNS = 4;
const STILL = [0.45, 0.7, 0.55, 0.9]; // A held pose, for reduced motion and the frozen preview.
const MIN_SHOWN = 700; // Long enough to read as a moment, not a flicker.

// The little wallet from the Overview hero: leather, a card peeking out, the pocket over it.
function Wallet() {
  return (
    <Svg width={112} height={78} viewBox="0 0 112 78">
      <Rect width={112} height={78} rx={18} fill={color.rustDeep} />
      <Rect x={9} y={8} width={94} height={40} rx={10} fill="#E8ECEC" />
      <Path d="M0 38Q0 28 10 28H38C44 28 44 36 50 36H62C68 36 68 28 74 28H102Q112 28 112 38V60Q112 78 94 78H18Q0 78 0 60Z" fill={color.rust} />
      <Path d="M10 32H38C44 32 44 40 50 40H62C68 40 68 32 74 32H102" fill="none" stroke="#fff" strokeOpacity={0.35} strokeDasharray="3 3" />
    </Svg>
  );
}

// Shown while Krona opens: the data, the fonts and icons, every tab mounted and settled.
// step: which of STEPS is under way. fontsReady: Poppins can be used. done: everything is ready.
// onReveal fires as it starts to fade, onHidden once it's gone.
// frozen: holds still, for looking it over (see app/loading-preview.js).
export function LoadingScreen({ step, done, fontsReady = true, frozen = false, onLayout, onReveal, onHidden }) {
  const calm = prefersReducedMotion();
  // Sized to the window itself, not to whatever it sits in: while the app mounts underneath, the
  // layout around it shifts on iOS, and the middle jumped from the top of the screen to the bottom.
  const { width, height } = useWindowDimensions();
  const [shownAt] = useState(() => Date.now());
  const [columns] = useState(() => STILL.map((h) => new Animated.Value(frozen || calm ? h : 0.3)));
  const [fade] = useState(() => new Animated.Value(1));
  const [breathe] = useState(() => new Animated.Value(0));

  // The wallet breathes gently while it waits.
  useEffect(() => {
    if (calm || frozen) return undefined;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(breathe, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
      Animated.timing(breathe, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The chart's columns rise and fall one after another, like a wave passing through.
  const [wave] = useState(() => columns.map((v, i) => Animated.loop(Animated.sequence([
    Animated.delay(i * 140),
    Animated.timing(v, { toValue: 1, duration: 380, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
    Animated.timing(v, { toValue: 0.3, duration: 380, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
    Animated.delay((COLUMNS - 1 - i) * 140),
  ]))));
  useEffect(() => {
    if (calm || frozen) return undefined;
    wave.forEach((loop) => loop.start());
    return () => wave.forEach((loop) => loop.stop());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Once everything's ready (and it's been up long enough), the columns all rise to full and it fades away.
  useEffect(() => {
    if (!done || frozen) return undefined;
    // Each step also has a timer behind it, so a paused animation can never leave the app covered.
    let revealed = false;
    let hidden = false;
    const reveal = () => { if (!revealed) { revealed = true; onReveal(); } };
    const hide = () => { if (!hidden) { hidden = true; onHidden(); } };
    const timers = [];
    timers.push(setTimeout(() => {
      wave.forEach((loop) => loop.stop());
      // The columns jump up to full; nothing waits for their springs to settle.
      Animated.stagger(45, columns.map((v) => Animated.spring(v, { toValue: 1, damping: 12, stiffness: 260, useNativeDriver: native }))).start();
      // Then, on a beat of its own, the app is revealed and the screen fades off it. Timers, not
      // animation callbacks, so the fade always gets to play (and a stalled frame can't hold it up).
      timers.push(setTimeout(() => {
        reveal();
        Animated.timing(fade, { toValue: 0, duration: calm ? 150 : 380, easing: Easing.in(Easing.quad), useNativeDriver: native }).start(hide);
        timers.push(setTimeout(hide, 1200));
      }, calm ? 0 : 320));
    }, Math.max(0, MIN_SHOWN - (Date.now() - shownAt))));
    return () => timers.forEach(clearTimeout);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const lift = fade.interpolate({ inputRange: [0, 1], outputRange: [calm ? 1 : 1.06, 1] });
  return (
    <Animated.View
      style={[s.screen, { width, height, opacity: fade }]}
      onLayout={onLayout}
      pointerEvents={done ? 'none' : 'auto'}
      accessibilityRole="progressbar"
      accessibilityLabel={`Loading Krona. ${STEPS[step]}`}
    >
      <Animated.View style={[s.middle, { transform: [{ scale: lift }] }]}>
        <Animated.View style={{ transform: [{ scale: breathe.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }) }] }}>
          <Wallet />
        </Animated.View>
        <Text style={[s.word, fontsReady ? s.wordFont : s.wordPlain]}>Krona</Text>
        <View style={s.chart}>
          {columns.map((v, i) => (
            <Animated.View key={i} style={[s.column, { transform: [{ scaleY: v }] }]} />
          ))}
        </View>
        <Text style={[s.step, fontsReady && s.stepFont]}>{done ? 'Ready' : STEPS[step]}</Text>
      </Animated.View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  screen: { position: 'absolute', top: 0, left: 0, backgroundColor: color.page, alignItems: 'center', justifyContent: 'center', zIndex: 100 },
  middle: { alignItems: 'center', gap: 14 },
  word: { fontSize: 34, letterSpacing: -1.4, color: color.ink, marginTop: 4 },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 30, marginTop: 4 },
  column: { width: 9, height: 30, borderRadius: 4.5, backgroundColor: color.accent, transformOrigin: 'bottom' },
  step: { fontSize: 13, color: color.ink2 },
  // Until Poppins is in, the system font stands in (asking for an unloaded font errors on iOS).
  wordFont: { fontFamily: fonts.w700 },
  wordPlain: { fontWeight: '700' },
  stepFont: { fontFamily: fonts.w400 },
});
