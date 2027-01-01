import * as Haptics from 'expo-haptics';
import { useRevealed } from './ready.js';
import { Children, useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

// One feel for the whole app: quick, slightly springy, never bouncy enough to wait for.
export const SPRING = { damping: 18, stiffness: 260, mass: 0.8 };
const native = Platform.OS !== 'web';

// People who ask their phone for less motion get fades and instant moves instead.
let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { reduceMotion = v; }).catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => { reduceMotion = v; });
export const prefersReducedMotion = () => reduceMotion;

// Haptics: a tick for choosing, a tap for doing, a buzz for done or wrong. The web has none.
export const haptic = {
  select: () => native && Haptics.selectionAsync().catch(() => {}),
  tap: () => native && Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
  firm: () => native && Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}),
  success: () => native && Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
  warn: () => native && Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {}),
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// A Pressable that sinks a little under the finger and springs back, with an optional haptic.
// feel: 'tap' | 'select' | 'firm' | null. scale: how far it sinks.
export function Press({ style, onPress, onPressIn, onPressOut, feel = 'tap', scale = 0.96, disabled, children, ...rest }) {
  const [v] = useState(() => new Animated.Value(1));
  const to = (value) => {
    if (reduceMotion) { v.setValue(1); return; }
    Animated.spring(v, { toValue: value, ...SPRING, useNativeDriver: native }).start();
  };
  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={(e) => { to(scale); onPressIn?.(e); }}
      onPressOut={(e) => { to(1); onPressOut?.(e); }}
      onPress={onPress ? (e) => { if (feel) haptic[feel]?.(); onPress(e); } : undefined}
      style={[style, { transform: [{ scale: v }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}

// Content that rises into place when it first appears. Give it a key to replay on change.
// While the loading screen is up it waits, so the app's first view assembles itself as it's revealed.
// fade={false} moves without fading: native glass won't draw under a parent fading in from clear.
// scale starts it that much smaller.
// Whether the opening, where everything moves into place as the loading screen lifts, has played.
// It plays once per launch: after that, intro pieces that mount (switching tabs, say) are just there.
let introPlayed = false;

export function FadeIn({ children, style, delay = 0, distance = 10, duration = 260, fade = true, scale = 1, intro = false, ...rest }) {
  const revealed = useRevealed();
  const [skip] = useState(() => intro && introPlayed);
  const [v] = useState(() => new Animated.Value(skip ? 1 : 0));
  useEffect(() => {
    if (!revealed || skip) return;
    if (intro) introPlayed = true;
    Animated.timing(v, { toValue: 1, duration: reduceMotion ? 120 : duration, delay, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [revealed]); // eslint-disable-line react-hooks/exhaustive-deps
  const calm = reduceMotion;
  const transform = [
    { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [calm ? 0 : distance, 0] }) },
    ...(scale !== 1 && !calm ? [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [scale, 1] }) }] : []),
  ];
  return <Animated.View {...rest} style={[style, { transform }, fade && { opacity: v }]}>{children}</Animated.View>;
}

// Its children rise in one after another, a beat apart. Empty children are skipped.
// Children rising into place one after another, as part of the opening.
export function Stagger({ children, start = 0, step = 70, distance = 16 }) {
  return Children.toArray(children).map((child, i) => (
    <FadeIn key={child.key ?? i} intro delay={start + i * step} distance={distance} duration={340}>{child}</FadeIn>
  ));
}

// A white pill that slides under the chosen one of several equal parts (tabs, segments).
// Put it first inside a row whose children share the width equally; inset is the row's padding.
export function Slider({ count, index, inset = 0, style }) {
  const [width, setWidth] = useState(0);
  const [x] = useState(() => new Animated.Value(index));
  useEffect(() => {
    if (reduceMotion) x.setValue(index);
    else Animated.spring(x, { toValue: index, ...SPRING, useNativeDriver: native }).start();
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  const part = width ? (width - inset * 2) / count : 0;
  return (
    <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} pointerEvents="none" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {part && index >= 0 ? (
        <Animated.View
          style={[{ position: 'absolute', top: inset, bottom: inset, left: inset, width: part }, style, { transform: [{ translateX: Animated.multiply(x, part) }] }]}
        />
      ) : null}
    </View>
  );
}

// A row that slides left under the finger to show actions behind it, like Mail.
// actions: [{ label, icon, tint, onPress }], drawn right to left. Screen readers get them as actions instead.
// renderIcon draws an icon by name, so this file needn't know the icon set.
const ACTION_WIDTH = 78;
export function SwipeRow({ actions, children, renderIcon, style, accessibilityLabel }) {
  const width = actions.length * ACTION_WIDTH;
  const [swipe] = useState(() => {
    const x = new Animated.Value(0);
    let open = false;
    let from = 0;
    let passed = false;
    const settle = (toOpen) => {
      open = toOpen;
      if (reduceMotion) x.setValue(toOpen ? -width : 0);
      else Animated.spring(x, { toValue: toOpen ? -width : 0, ...SPRING, useNativeDriver: native }).start();
    };
    const responder = PanResponder.create({
      // Only a mostly sideways drag takes the row; up and down stay with the page.
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderGrant: () => { from = open ? -width : 0; passed = open; x.stopAnimation(); },
      onPanResponderMove: (_, g) => {
        const next = Math.min(0, Math.max(-width - 24, from + g.dx));
        x.setValue(next);
        // A tick as it crosses the point where letting go would open it.
        if ((next < -width / 2) !== passed) { passed = !passed; haptic.select(); }
      },
      onPanResponderRelease: (_, g) => settle(from + g.dx < -width / 2 || g.vx < -0.5),
      onPanResponderTerminate: () => settle(open),
      onPanResponderTerminationRequest: () => false,
    });
    return { x, responder, close: () => settle(false), isOpen: () => open };
  });
  const run = (action) => { swipe.close(); action.onPress(); };
  return (
    <View
      style={[{ overflow: 'hidden' }, style]}
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={actions.map((a) => ({ name: a.label, label: a.label }))}
      onAccessibilityAction={(e) => { const a = actions.find((one) => one.label === e.nativeEvent.actionName); if (a) a.onPress(); }}
    >
      <View style={[swipeStyles.actions, { width }]}>
        {actions.map((a) => (
          <Press key={a.label} feel="tap" scale={0.9} onPress={() => run(a)} style={[swipeStyles.action, { backgroundColor: a.tint }]} accessibilityRole="button" accessibilityLabel={a.label}>
            {renderIcon?.(a.icon)}
            <Text style={swipeStyles.actionText}>{a.label}</Text>
          </Press>
        ))}
      </View>
      <Animated.View {...swipe.responder.panHandlers} style={{ transform: [{ translateX: swipe.x }] }}>
        {/* Tapping an open row closes it rather than opening what's underneath. */}
        {typeof children === 'function' ? children({ close: swipe.close, isOpen: swipe.isOpen }) : children}
      </Animated.View>
    </View>
  );
}

const swipeStyles = StyleSheet.create({
  actions: { position: 'absolute', right: 0, top: 0, bottom: 0, flexDirection: 'row', gap: 6, padding: 6, paddingRight: 0 },
  action: { flex: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center', gap: 3 },
  actionText: { color: '#FFFFFF', fontSize: 12.5, fontFamily: 'Poppins_600SemiBold' },
});
