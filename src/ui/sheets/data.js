import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getSession } from '../../core/db.js';
import { longDate } from '../../core/dates.js';
import { importCsv } from '../../core/sync.js';
import { getWallets } from '../../core/wallets.js';
import { bankConfig, bankSupported, finishConnect, saveBankConfig, startConnect, syncNow } from '../bank.js';
import { bytesToText, pickFile } from '../files.js';
import { Body, Button, Caps, Chip, Chips, Field, LinkButton, Muted, Note } from '../kit.js';
import { useApp } from '../store.js';
import { color, fonts, space } from '../theme.js';
import { SheetFrame } from './host.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const describeSync = ({ added, transfers = 0 }) => `${plural(added, 'new transaction')}${transfers ? `, ${plural(transfers, 'transfer')} matched` : ''}.`;

export function ImportSheet() {
  const { db, act, closeSheet, setOverviewMonth } = useApp();
  const existing = getWallets(db).filter((w) => w.source === 'csv');
  const [name, setName] = useState('');
  const [file, setFile] = useState(null);

  const choose = async () => {
    const picked = await pickFile();
    if (picked) setFile(picked);
  };
  const run = async () => {
    const worked = await act(() => {
      if (!name.trim()) throw new Error('Name the account this statement is from.');
      if (!file) throw new Error('Choose a CSV file first.');
      return importCsv(db, file.bytes, name, file.name);
    }, (r) => {
      const parts = [`Imported ${plural(r.added, 'new transaction')}`];
      if (r.duplicates) parts.push(`${r.duplicates} already here`);
      if (r.skipped) parts.push(`${plural(r.skipped, 'row')} skipped`);
      if (r.transfers) parts.push(`${plural(r.transfers, 'transfer')} matched`);
      return `${parts.join(', ')}.`;
    });
    if (worked) {
      setOverviewMonth(null); // Jump to the newest month, which is probably what was imported.
      closeSheet();
    }
  };
  return (
    <SheetFrame title="Import a statement" footer={<Button title="Import" onPress={run} disabled={!file} />}>
      <Muted>Use a CSV file with date and amount columns, in Icelandic or English. Importing the same file twice won't create duplicates.</Muted>
      <Field label="Which account is this statement from?" value={name} onChangeText={setName} placeholder="For example, Savings" autoCorrect={false} />
      {existing.length ? <Chips>{existing.map((w) => <Chip key={w.id} label={w.name} on={w.name === name} onPress={() => setName(w.name)} />)}</Chips> : null}
      <Muted>Give each bank account its own name and reuse it for later statements, so transfers between them can be recognised.</Muted>
      <Button title={file ? file.name : 'Choose CSV file'} kind="secondary" onPress={choose} />
    </SheetFrame>
  );
}

// How to get an Enable Banking application of your own, start to finish. Steps 1 to 5 are easier on a computer.
const SETUP = [
  {
    title: 'Publish the page the bank sends you back to',
    text: 'Enable Banking only returns to a public web page, not straight to an app. Make a public GitHub repository named krona, upload the contents of the site folder (not the whole app), then under Settings, Pages, publish from the main branch.',
    link: ['Make the repository', 'https://github.com/new'],
  },
  {
    title: 'Make an Enable Banking account',
    text: 'Sign up, then open the applications page in the Control Panel.',
    link: ['Open the Control Panel', 'https://enablebanking.com/cp/applications'],
  },
  {
    title: 'Register a Production application',
    text: 'Choose Production and enter these addresses, with your GitHub username in place of YOU:',
    values: [['Redirect URL', 'https://YOU.github.io/krona/callback/'], ['Privacy policy and terms', 'https://YOU.github.io/krona/']],
  },
  {
    title: 'Keep the key it makes',
    text: 'Let the browser generate the key. It downloads a file named after your application ID, ending in .pem. The ID is also shown on the application page.',
  },
  {
    title: 'Link your accounts',
    text: 'Choose Activate by linking accounts and log in to Íslandsbanki. This personal mode only reaches accounts you own.',
  },
  {
    title: 'Bring the key to this phone',
    text: 'AirDrop the .pem file or save it to Files. Then fill in the form below and choose Save.',
  },
  {
    title: 'Connect',
    text: 'Choose Connect Íslandsbanki and log in. Bank access lasts up to 90 days; reconnect when it runs out and your history is kept.',
  },
];

function SetupGuide() {
  return (
    <View style={g.list} accessibilityRole="list">
      {SETUP.map((step, i) => (
        <View key={step.title} style={g.step}>
          <View style={g.number}><Text style={g.numberText}>{i + 1}</Text></View>
          <View style={g.body}>
            <Text style={g.title}>{step.title}</Text>
            <Text style={g.text}>{step.text}</Text>
            {step.values ? step.values.map(([label, value]) => (
              <View key={label} style={g.value}>
                <Text style={g.valueLabel}>{label}</Text>
                <Text style={g.valueText} selectable>{value}</Text>
              </View>
            )) : null}
            {step.link ? <LinkButton title={step.link[0]} onPress={() => WebBrowser.openBrowserAsync(step.link[1])} /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function BankSheet() {
  const { db, act, closeSheet, setOverviewMonth, toast } = useApp();
  const session = getSession(db);
  const expired = Boolean(session?.valid_until) && new Date(session.valid_until) < new Date();
  const connected = session && !expired;
  const [config, setConfig] = useState(null);
  const [editing, setEditing] = useState(false);
  const [applicationId, setApplicationId] = useState('');
  const [redirectUrl, setRedirectUrl] = useState('');
  const [pem, setPem] = useState(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    bankConfig(db).then((c) => {
      setConfig(c);
      setApplicationId(c.applicationId);
      setRedirectUrl(c.redirectUrl);
      setEditing(!c.applicationId || !c.hasKey);
    });
  }, [db]);

  const busyAct = async (fn, success) => {
    setBusy(true);
    const worked = await act(fn, success);
    setBusy(false);
    return worked;
  };

  const chooseKey = async () => {
    const picked = await pickFile();
    if (picked) setPem(bytesToText(picked.bytes));
  };
  const save = async () => {
    const worked = await busyAct(() => saveBankConfig(db, { applicationId, redirectUrl, pem }), 'Saved. The key is in this phone\'s secure storage.');
    if (worked) {
      setConfig(await bankConfig(db));
      setPem(null);
      setEditing(false);
    }
  };
  const connect = async () => {
    setBusy(true);
    try {
      const result = await startConnect(db);
      if (result) {
        toast(`Connected ${plural(result.accounts, 'account')}. ${describeSync(result)}`);
        setOverviewMonth(null);
        await act(() => {});
        closeSheet();
      } else {
        setPasted('');
        setPasting(true);
      }
    } catch (err) {
      toast(err.message);
    }
    setBusy(false);
  };
  const finish = async () => {
    const worked = await busyAct(() => finishConnect(db, pasted), (r) => `Connected ${plural(r.accounts, 'account')}. ${describeSync(r)}`);
    if (worked) {
      setOverviewMonth(null);
      closeSheet();
    }
  };
  const sync = () => busyAct(() => syncNow(db), (r) => (r.errors.length ? `Some accounts could not be synced: ${r.errors.join('; ')}` : describeSync(r)));

  if (!bankSupported) {
    return (
      <SheetFrame title="Bank connection">
        <Note>Bank connection works in the phone app, not in the browser preview. Here's how to set it up there.</Note>
        <SetupGuide />
      </SheetFrame>
    );
  }
  if (!config) return <SheetFrame title="Bank connection"><Muted>Loading…</Muted></SheetFrame>;

  if (pasting) {
    return (
      <SheetFrame title="Finish connecting" footer={<Button title="Finish" onPress={finish} disabled={busy || !pasted.trim()} />}>
        <Body>After logging in to Íslandsbanki you land on your redirect page. Copy the full address from that page and paste it here.</Body>
        <Field label="Address" value={pasted} onChangeText={setPasted} autoCapitalize="none" autoCorrect={false} multiline style={{ minHeight: 90 }} />
        <Button title="Start again" kind="quiet" onPress={() => setPasting(false)} />
      </SheetFrame>
    );
  }

  if (editing) {
    return (
      <SheetFrame title="Set up the bank connection" footer={<Button title="Save" onPress={save} disabled={busy} />}>
        <Muted>Krona connects to Íslandsbanki through Enable Banking, a licensed open banking service, using an application of your own. It only reads your accounts. CSV import works without any of this.</Muted>
        {config.applicationId && !showGuide ? (
          <LinkButton title="Show the setup steps" onPress={() => setShowGuide(true)} />
        ) : <SetupGuide />}
        <Caps>Your details</Caps>
        <Field label="Application ID" value={applicationId} onChangeText={setApplicationId} autoCapitalize="none" autoCorrect={false} />
        <Field label="Redirect URL you registered" value={redirectUrl} onChangeText={setRedirectUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://you.github.io/krona/callback/" />
        <Caps>Private key (.pem)</Caps>
        <Button title={pem ? 'Key chosen' : config.hasKey ? 'Replace key file' : 'Choose key file'} kind="secondary" onPress={chooseKey} />
        <Muted>The key stays in this phone's secure storage, and goes to no one but is used to sign requests to Enable Banking. Delete the copy you moved to the phone afterwards.</Muted>
      </SheetFrame>
    );
  }

  return (
    <SheetFrame title="Bank connection">
      {connected ? <Note tone="good">Connected to Íslandsbanki{session.valid_until ? ` until ${longDate(session.valid_until.slice(0, 10))}` : ''}.</Note> : null}
      {expired ? <Note tone="warn">Your bank consent has expired. Reconnect to renew it. Your history is kept.</Note> : null}
      {!session ? <Body>Krona only reads your accounts. It has no way to make payments.</Body> : null}
      <View style={{ gap: 8 }}>
        {connected ? <Button title={busy ? 'Syncing…' : 'Sync now'} onPress={sync} disabled={busy} /> : null}
        <Button title={session ? 'Reconnect Íslandsbanki' : 'Connect Íslandsbanki'} kind={connected ? 'secondary' : 'primary'} onPress={connect} disabled={busy} />
        <Button title="Paste a login address" kind="quiet" onPress={() => { setPasted(''); setPasting(true); }} />
        <Button title="Change setup" kind="quiet" onPress={() => setEditing(true)} />
      </View>
    </SheetFrame>
  );
}

const g = StyleSheet.create({
  list: { gap: space.lg },
  step: { flexDirection: 'row', gap: space.md },
  number: { width: 28, height: 28, borderRadius: 14, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
  numberText: { fontFamily: fonts.w600, fontSize: 13, color: '#fff' },
  body: { flex: 1, gap: 6, alignItems: 'flex-start' },
  title: { fontFamily: fonts.w600, fontSize: 15, color: color.ink, marginTop: 3 },
  text: { fontFamily: fonts.w400, fontSize: 14, lineHeight: 20, color: color.ink2 },
  value: { alignSelf: 'stretch', backgroundColor: color.field, borderRadius: 12, paddingHorizontal: space.md, paddingVertical: space.sm },
  valueLabel: { fontFamily: fonts.w500, fontSize: 12, color: color.ink3 },
  valueText: { fontFamily: fonts.w500, fontSize: 13, color: color.ink },
});
