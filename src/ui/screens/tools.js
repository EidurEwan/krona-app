import * as LocalAuthentication from 'expo-local-authentication';
import { useState } from 'react';
import { Platform, Switch, View } from 'react-native';
import { getGoals } from '../../core/budget.js';
import { getSetting, setSetting } from '../../core/wallets.js';
import { Card, Header, IconCircle, Muted, Page, Row } from '../kit.js';
import { useApp } from '../store.js';
import { color } from '../theme.js';

const track = { true: color.accent };

export function ToolsScreen() {
  const { db, open, hidden, setHidden, toast, currency } = useApp();
  const [lock, setLock] = useState(() => getSetting(db, 'lock') === '1');
  const goals = getGoals(db, currency);

  const toggleLock = async (next) => {
    if (next) {
      if (Platform.OS === 'web' || !(await LocalAuthentication.isEnrolledAsync())) {
        toast('Set up Face ID, Touch ID or a passcode on this phone first.');
        return;
      }
      const { success } = await LocalAuthentication.authenticateAsync({ promptMessage: 'Turn on the Krona lock' });
      if (!success) return;
    }
    setSetting(db, 'lock', next ? '1' : '0');
    setLock(next);
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Tools" />
      <Page>
        <Card rows title="Plan">
          <Row left={<IconCircle name="flag-outline" />} title="Savings goals" subtitle={goals.length ? `${goals.length} active` : 'Set a target'} onPress={() => open('goals')} />
          <Row left={<IconCircle name="repeat" />} title="Repeating" subtitle="Subscriptions and bills" onPress={() => open('subscriptions')} />
          <Row left={<IconCircle name="calculator-outline" />} title="Calculators" subtitle="Savings growth and loans" onPress={() => open('calculators')} />
          <Row left={<IconCircle name="pricetags-outline" />} title="Categories" subtitle="Add your own" last onPress={() => open('categories')} />
        </Card>
        <Card rows title="Bring data in">
          <Row left={<IconCircle name="document-text-outline" />} title="Import CSV" subtitle="A statement from your bank" onPress={() => open('import')} />
          <Row left={<IconCircle name="business-outline" />} title="Íslandsbanki" subtitle="Connect or sync" onPress={() => open('bank')} />
          <Row left={<IconCircle name="git-branch-outline" />} title="Rules" subtitle="Your category corrections" onPress={() => open('rules')} />
          <Row left={<IconCircle name="save-outline" />} title="Backup & data" subtitle="Export, restore, delete" last onPress={() => open('data')} />
        </Card>
        <Card rows title="Privacy">
          <Row left={<IconCircle name="eye-off-outline" />} title="Hide amounts" subtitle="For looking at Krona in public" right={<Switch value={hidden} onValueChange={setHidden} trackColor={track} accessibilityLabel="Hide amounts" />} />
          <Row left={<IconCircle name="lock-closed-outline" />} title="Lock with Face ID" subtitle="Asks when Krona opens" last right={<Switch value={lock} onValueChange={toggleLock} trackColor={track} accessibilityLabel="Lock with Face ID" />} />
        </Card>
        <Muted>Krona keeps your data only on this phone and has no way to make payments. Nothing here is financial advice.</Muted>
      </Page>
    </View>
  );
}
