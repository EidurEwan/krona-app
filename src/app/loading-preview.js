import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoadingScreen, STEPS } from '../ui/loading.js';
import { color, fonts } from '../ui/theme.js';

// The loading screen held still, for looking it over piece by piece. Only in development builds.
// Open /loading-preview. The chips along the bottom pick which step it's frozen on.
export default function LoadingPreview() {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState(1);
  if (!__DEV__) return <Redirect href="/" />;
  return (
    <View style={{ flex: 1 }}>
      <LoadingScreen step={step} done={false} frozen />
      <View style={[s.picker, { bottom: insets.bottom + 16 }]}>
        <Text style={s.label}>Frozen preview</Text>
        <View style={s.row}>
          {STEPS.map((name, i) => (
            <Pressable key={name} onPress={() => setStep(i)} style={[s.chip, i === step && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: i === step }}>
              <Text style={[s.chipText, i === step && s.chipTextOn]}>{i + 1}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  picker: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 8, zIndex: 200 },
  label: { fontFamily: fonts.w500, fontSize: 12, color: color.ink3 },
  row: { flexDirection: 'row', gap: 8 },
  chip: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: color.field },
  chipOn: { backgroundColor: color.ink },
  chipText: { fontFamily: fonts.w600, fontSize: 14, color: color.ink2 },
  chipTextOn: { color: color.page },
});
