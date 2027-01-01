import { Poppins_400Regular, Poppins_500Medium, Poppins_600SemiBold, Poppins_700Bold, useFonts } from '@expo-google-fonts/poppins';
import { Ionicons } from '@expo/vector-icons';
import * as LocalAuthentication from 'expo-local-authentication';
import { Slot } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getSetting } from '../core/wallets.js';
import { Button } from '../ui/kit.js';
import { LoadingScreen } from '../ui/loading.js';
import { RevealContext } from '../ui/ready.js';
import { SheetHost } from '../ui/sheets/host.js';
import { dbLoader } from '../ui/sqlite';
import { AppProvider, useApp } from '../ui/store.js';
import { color, fonts } from '../ui/theme.js';

// The native splash stays up until the loading screen has drawn, so there's no blank flash between them.
SplashScreen.preventAutoHideAsync().catch(() => {});

// Fires once the app beneath the loading screen has mounted and had a couple of frames to lay out,
// so every tab, chart and glass pane is drawn before it's shown.
// Frames can be paused (an app opened in the background, a hidden window), so a timer backs them up.
function Settled({ onSettled }) {
  useEffect(() => {
    let fired = false;
    const once = () => { if (!fired) { fired = true; onSettled(); } };
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(once); });
    const backup = setTimeout(once, 1500);
    return () => { cancelAnimationFrame(frame); clearTimeout(backup); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function LockGate({ children }) {
  const { db } = useApp();
  const [locked, setLocked] = useState(() => Platform.OS !== 'web' && getSetting(db, 'lock') === '1');
  const unlock = useCallback(async () => {
    const { success } = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Krona' });
    if (success) setLocked(false);
  }, []);
  // unlock only sets state after the Face ID prompt returns.
  useEffect(() => { if (locked) unlock(); }, []); // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect
  if (!locked) return children;
  return (
    <View style={s.lock}>
      <Text style={s.lockTitle}>Krona is locked</Text>
      <Button title="Unlock" onPress={unlock} />
    </View>
  );
}

export default function RootLayout() {
  const [dbReady, setDbReady] = useState(!dbLoader);
  const [settled, setSettled] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [loaderGone, setLoaderGone] = useState(false);
  const { width } = useWindowDimensions();
  // The fonts and the icon set. If they can't load, carry on in the system font rather than stall.
  const [fontsLoaded, fontError] = useFonts({ Poppins_400Regular, Poppins_500Medium, Poppins_600SemiBold, Poppins_700Bold, ...Ionicons.font });
  useEffect(() => {
    if (!dbReady) dbLoader().then(() => setDbReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The loading screen goes up straight away; the app mounts beneath it once fonts and data are in.
  const fontsReady = Boolean(fontsLoaded || fontError);
  const step = !fontsReady ? 0 : !dbReady ? 1 : !settled ? 2 : 3;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.page }}>
      {fontsReady && dbReady ? (
        <SafeAreaProvider>
          <AppProvider>
            <RevealContext.Provider value={revealed}>
              <StatusBar style="dark" />
              {/* Until the reveal the app waits off to the side, fully laid out but out of sight.
                  Covering it isn't enough on iOS: native glass can draw above the loading screen. */}
              <View style={[s.app, !revealed && { transform: [{ translateX: width * 2 }] }]}>
                <LockGate>
                  <Slot />
                  <SheetHost />
                </LockGate>
              </View>
              <Settled onSettled={() => setSettled(true)} />
            </RevealContext.Provider>
          </AppProvider>
        </SafeAreaProvider>
      ) : null}
      {loaderGone ? null : (
        <LoadingScreen
          step={step}
          fontsReady={fontsReady}
          done={settled}
          onLayout={() => SplashScreen.hideAsync().catch(() => {})}
          onReveal={() => setRevealed(true)}
          onHidden={() => setLoaderGone(true)}
        />
      )}
    </GestureHandlerRootView>
  );
}

const s = StyleSheet.create({
  app: { flex: 1 },
  lock: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, backgroundColor: color.page },
  lockTitle: { fontSize: 17, fontFamily: fonts.w600, color: color.ink },
});
