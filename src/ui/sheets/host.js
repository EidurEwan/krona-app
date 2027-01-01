import { createElement, useEffect, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, ScrollView as GestureScrollView, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, CircleButton } from '../kit.js';
import { FadeIn, haptic, prefersReducedMotion, SPRING } from '../motion.js';
import { useApp } from '../store.js';
import { color, fonts } from '../theme.js';
import { BankSheet, ImportSheet } from './data.js';
import { CategoriesSheet, RulesSheet, DataSheet } from './manage.js';
import { CalculatorSheet, FilterSheet, GoalSheet, GoalsSheet, MerchantSheet, PaydaySheet, PlanLineSheet, SubscriptionsSheet } from './planning.js';
import { TransactionSheet } from './transaction.js';
import { GrowthSheet, PurposeSheet, TransferSheet, WalletSheet } from './wallet.js';

const SHEETS = {
  bank: BankSheet,
  calculators: CalculatorSheet,
  categories: CategoriesSheet,
  data: DataSheet,
  filter: FilterSheet,
  goal: GoalSheet,
  goals: GoalsSheet,
  growth: GrowthSheet,
  purpose: PurposeSheet,
  import: ImportSheet,
  merchant: MerchantSheet,
  payday: PaydaySheet,
  planLine: PlanLineSheet,
  rules: RulesSheet,
  subscriptions: SubscriptionsSheet,
  transaction: TransactionSheet,
  transfer: TransferSheet,
  wallet: WalletSheet,
};

const native = Platform.OS !== 'web';

const CLOSE_AT = 120; // How far down a drag must go before letting go closes it.

// Follows a downward drag on a popup and closes it when let go far or fast enough; otherwise it springs back.
// canStart says whether a drag may begin here (a sheet only once its list is scrolled to the top).
// Made once per popup: everything it needs is passed in, and onClose only pops state through a setter.
function makeDrag(y, onClose, canStart = () => true) {
  let passed = false;
  const wants = (g) => g.dy > 8 && g.dy > Math.abs(g.dx) * 1.3 && canStart();
  return PanResponder.create({
    // Capture, so a drag down on the content wins over the list when there's nothing above to scroll to.
    onMoveShouldSetPanResponderCapture: (_, g) => wants(g),
    onMoveShouldSetPanResponder: (_, g) => wants(g),
    onPanResponderGrant: () => { passed = false; y.stopAnimation(); },
    onPanResponderMove: (_, g) => {
      // Pulling up past the start gives a little, like a rubber band.
      y.setValue(g.dy >= 0 ? g.dy : g.dy / 6);
      // A tick as it crosses the point where letting go would close it.
      if ((g.dy > CLOSE_AT) !== passed) { passed = !passed; haptic.select(); }
    },
    onPanResponderRelease: (_, g) => {
      if (g.dy > CLOSE_AT || (g.vy > 1.1 && g.dy > 20)) {
        Animated.timing(y, { toValue: 800, duration: 180, useNativeDriver: native }).start(() => onClose());
      } else {
        Animated.spring(y, { toValue: 0, ...SPRING, useNativeDriver: native }).start();
      }
    },
    onPanResponderTerminate: () => Animated.spring(y, { toValue: 0, ...SPRING, useNativeDriver: native }).start(),
    onPanResponderTerminationRequest: () => false,
  });
}

// A sheet springs up from the bottom. Drag it down anywhere to close it: by its top at any time,
// or by its content once that's scrolled to the top.
// The drag is a native gesture running alongside the list's own scrolling. A plain JS responder can't
// do this on a phone: the native list takes the touch first, and the JS side only hears "cancelled".
export function SheetFrame({ title, children, footer }) {
  const { closeSheet, sheets } = useApp();
  const insets = useSafeAreaInsets();
  const bottom = insets.bottom;
  const [y] = useState(() => new Animated.Value(prefersReducedMotion() ? 0 : 520));
  useEffect(() => {
    Animated.spring(y, { toValue: 0, damping: 24, stiffness: 240, mass: 0.9, useNativeDriver: native }).start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const dismiss = () => {
    Animated.timing(y, { toValue: 700, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: native }).start(() => closeSheet());
  };
  // Where the list is scrolled to, and the drag in progress. Only the gesture callbacks touch it.
  const [drag] = useState(() => {
    const state = { top: 0, base: null, passed: false };
    return {
      onScroll: (e) => { state.top = e.nativeEvent.contentOffset.y; },
      // Already at the top when the finger lands: the sheet follows from the very first point.
      begin: () => { state.base = state.top <= 0 ? 0 : null; state.passed = false; },
      // The sheet moves only from the moment the list is at its top, so a scroll that reaches
      // the top and keeps pulling carries straight on into closing it.
      move: (dy) => {
        if (state.base === null) {
          if (state.top > 0 || dy <= 0) return;
          state.base = dy;
        }
        const pull = Math.max(0, dy - state.base);
        y.setValue(pull);
        if ((pull > CLOSE_AT) !== state.passed) { state.passed = !state.passed; haptic.select(); }
      },
      end: (dy, vy) => {
        if (state.base === null) return;
        const pull = dy - state.base;
        state.base = null;
        if (pull > CLOSE_AT || (vy > 900 && pull > 20)) {
          Animated.timing(y, { toValue: 800, duration: 180, useNativeDriver: native }).start(() => closeSheet());
        } else {
          Animated.spring(y, { toValue: 0, ...SPRING, useNativeDriver: native }).start();
        }
      },
    };
  });
  const pan = usePanGesture({
    runOnJS: true,
    disableReanimated: true,
    activeOffsetY: [-10, 10],
    failOffsetX: [-14, 14], // Sideways drags stay with what's inside, like goal rows and charts.
    onBegin: drag.begin,
    onUpdate: (e) => drag.move(e.translationY),
    onDeactivate: (e) => drag.end(e.translationY, e.velocityY),
  });
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[s.sheet, { transform: [{ translateY: y }] }]}>
        {/* The sheet carries on below the screen's edge, out of sight. When the keyboard pushes it up,
            or a spring overshoots, this is what shows underneath instead of a gap. */}
        <View style={s.below} pointerEvents="none" />
        <View>
          <View style={s.grabber} />
          <View style={s.head}>
            {sheets.length > 1 ? (
              <CircleButton name="chevron-back" label="Back" onPress={closeSheet} />
            ) : <View style={{ width: 42 }} />}
            <Text style={s.title} numberOfLines={1}>{title}</Text>
            <CircleButton name="close" label="Close" onPress={dismiss} />
          </View>
        </View>
        <GestureScrollView
          simultaneousWith={pan}
          contentContainerStyle={{ padding: 18, gap: 14, paddingBottom: footer ? 18 : bottom + 24 }}
          keyboardShouldPersistTaps="handled"
          onScroll={drag.onScroll}
          scrollEventThrottle={16}
          // No bounce at the top, so pulling down there moves the sheet instead of the list.
          bounces={false}
          overScrollMode="never"
        >
          {children}
        </GestureScrollView>
        {footer ? <View style={[s.footer, { paddingBottom: bottom + 12 }]}>{footer}</View> : null}
      </Animated.View>
    </GestureDetector>
  );
}

export function ToastView() {
  const { toastState, clearToast } = useApp();
  const insets = useSafeAreaInsets();
  if (!toastState) return null;
  return (
    <FadeIn key={toastState.message} distance={-14} style={[s.toast, { top: insets.top + 10 }]} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Text style={s.toastText}>{toastState.message}</Text>
      {toastState.action ? (
        <Pressable onPress={() => { clearToast(); toastState.action.run(); }} hitSlop={8} accessibilityRole="button">
          <Text style={s.toastAction}>{toastState.action.label}</Text>
        </Pressable>
      ) : null}
    </FadeIn>
  );
}

// The dialog card can be dragged down to cancel, like a sheet.
function DialogCard({ children, onCancel }) {
  const [y] = useState(() => new Animated.Value(0));
  const [pan] = useState(() => makeDrag(y, onCancel));
  return (
    <Animated.View style={[s.dialog, { transform: [{ translateY: y }] }]} {...pan.panHandlers}>
      {children}
    </Animated.View>
  );
}

function ConfirmView() {
  const { dialog, confirm, toast } = useApp();
  if (!dialog) return null;
  const run = async () => {
    try {
      await dialog.run();
      confirm(null);
    } catch (err) {
      confirm(null);
      toast(err.message);
    }
  };
  return (
    <View style={s.dialogBack}>
      <FadeIn distance={16} style={s.dialogWrap} accessibilityViewIsModal>
        <DialogCard key={dialog.title} onCancel={() => confirm(null)}>
        <Text style={s.dialogTitle}>{dialog.title}</Text>
        <Text style={s.dialogText}>{dialog.summary}</Text>
        {dialog.note ? <Text style={s.dialogNote}>{dialog.note}</Text> : null}
        <View style={{ gap: 8, marginTop: 8 }}>
          <Button title={dialog.button} kind="danger" onPress={run} />
          <Button title="Cancel" kind="secondary" onPress={() => confirm(null)} />
        </View>
        </DialogCard>
      </FadeIn>
    </View>
  );
}

// Only one native modal can show at a time, so every sheet and dialog lives inside this one.
export function SheetHost() {
  const { sheets, dialog, closeSheet } = useApp();
  const top = sheets.at(-1);
  return (
    <>
      <Modal visible={Boolean(top || dialog)} transparent animationType="fade" onRequestClose={closeSheet} statusBarTranslucent>
        {/* A modal is its own native window, so gestures inside it need their own root. */}
        <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardAvoidingView style={s.back} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {top ? (
            <>
              <Pressable style={{ flex: 1, minHeight: 50 }} onPress={closeSheet} accessibilityLabel="Close" />
              {createElement(SHEETS[top.name], { key: top.key, ...top.props })}
            </>
          ) : <View style={{ flex: 1 }} />}
        </KeyboardAvoidingView>
        <ConfirmView />
        <ToastView />
        </GestureHandlerRootView>
      </Modal>
      {!top && !dialog ? <ToastView /> : null}
    </>
  );
}

const s = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(16, 41, 43, 0.35)' },
  sheet: { backgroundColor: color.page, borderTopLeftRadius: 32, borderTopRightRadius: 32, maxHeight: '92%', width: '100%', maxWidth: 600, alignSelf: 'center', flexShrink: 1 },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: color.ink3, opacity: 0.5, marginTop: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 12 },
  title: { flex: 1, fontSize: 18, fontFamily: fonts.w700, letterSpacing: -0.4, color: color.ink, textAlign: 'center' },
  below: { position: 'absolute', top: '100%', left: 0, right: 0, height: 1000, marginTop: -1, backgroundColor: color.page },
  footer: { paddingHorizontal: 18, paddingTop: 10, gap: 8 },
  toast: { position: 'absolute', left: 16, right: 16, backgroundColor: color.ink, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, zIndex: 50 },
  toastText: { color: '#fff', fontFamily: fonts.w400, fontSize: 14, flex: 1, lineHeight: 19 },
  toastAction: { color: color.accentSoft, fontFamily: fonts.w600, fontSize: 14 },
  dialogBack: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(16,41,43,0.4)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialogWrap: { width: '100%', maxWidth: 400 },
  dialog: { backgroundColor: color.card, borderRadius: 24, padding: 22, gap: 8 },
  dialogTitle: { fontSize: 19, fontFamily: fonts.w700, letterSpacing: -0.4, color: color.ink },
  dialogText: { fontFamily: fonts.w400, fontSize: 15, color: color.ink, lineHeight: 21 },
  dialogNote: { fontFamily: fonts.w400, fontSize: 13, color: color.ink2, lineHeight: 18 },
});
