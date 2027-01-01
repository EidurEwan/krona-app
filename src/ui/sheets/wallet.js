import { useState } from 'react';
import { View } from 'react-native';
import { shortDate } from '../../core/dates.js';
import { deleteAccount, deleteImport, getImportsByAccount } from '../../core/imports.js';
import { SAVINGS_CATEGORY, walletPurpose } from '../../core/categorize.js';
import { addTransfer, createWallet, getCategories, getWallets, setWalletBalance, setWalletGrowth, setWalletPurpose, updateWallet } from '../../core/wallets.js';
import { AmountField, Body, Button, Caps, Chip, Chips, DateField, Field, LinkButton, Muted, Note, Row, WalletCard } from '../kit.js';
import { useApp } from '../store.js';
import { color } from '../theme.js';
import { SheetFrame } from './host.js';
import { WalletChips } from './transaction.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A yearly rate in basis points, written the Icelandic way: 550 is "5,5%".
export const percent = (bp) => `${String(Math.round(bp) / 100).replace('.', ',')}%`;
export function growthText(w) {
  if (!w.growth_bp) return 'No interest or returns';
  return `${percent(w.growth_bp)} a year ${w.growth_kind === 'market' ? 'expected return' : 'interest'}`;
}
const KINDS = [['spending', 'Spending'], ['savings', 'Savings'], ['other', 'Other']];

export function KindChips({ value, onChange }) {
  return <Chips>{KINDS.map(([k, label]) => <Chip key={k} label={label} on={value === k} onPress={() => onChange(k)} />)}</Chips>;
}

// id is an existing wallet; leave it out to create one.
export function WalletSheet({ id }) {
  const { db, today, act, closeSheet, confirm, money, open } = useApp();
  const wallet = id ? getWallets(db).find((w) => w.id === id) : null;
  const [name, setName] = useState(wallet?.name ?? '');
  const [kind, setKind] = useState(wallet?.kind ?? 'spending');
  const [balance, setBalance] = useState(wallet?.balance ?? 0);
  const [negative] = useState((wallet?.balance ?? 0) < 0);
  const files = id ? getImportsByAccount(db).get(id) ?? [] : [];

  const save = async () => {
    const worked = await act(() => {
      if (wallet) {
        updateWallet(db, id, { name, kind });
        const target = negative ? -Math.abs(balance) : balance;
        if (target !== wallet.balance && (balance || wallet.balance !== null)) setWalletBalance(db, id, target, today);
      } else {
        createWallet(db, { name, kind, balanceMinor: balance });
      }
    }, wallet ? 'Saved.' : 'Wallet added.');
    if (worked) closeSheet();
  };

  const deleteFile = (file) => {
    const shared = file.transaction_count - file.unique_count;
    const parts = [`This deletes ${plural(file.unique_count, 'transaction')} from ${wallet.name}.`];
    if (shared) parts.push(`${plural(shared, 'transaction')} also in another file will stay.`);
    if (files.length === 1) parts.push("This is the wallet's only file, so the wallet goes too.");
    confirm({
      title: `Delete ${file.filename}?`,
      summary: parts.join(' '),
      note: "This can't be undone, but you can import the file again.",
      button: 'Delete file',
      run: async () => {
        let removed = false;
        await act(() => {
          const result = deleteImport(db, file.id);
          removed = result.accountRemoved;
          return result;
        }, ({ deleted }) => `Deleted ${plural(deleted, 'transaction')}.`);
        if (removed) closeSheet();
      },
    });
  };

  const removeWallet = () => confirm({
    title: `Delete ${wallet.name}?`,
    summary: 'This deletes the wallet and all of its transactions from Krona.',
    note: wallet.source === 'bank' ? "This can't be undone. The account comes back if you reconnect to Íslandsbanki." : "This can't be undone.",
    button: 'Delete wallet',
    run: async () => {
      if (await act(() => deleteAccount(db, id), ({ deleted }) => `Deleted ${wallet.name} and ${plural(deleted, 'transaction')}.`)) closeSheet();
    },
  });

  return (
    <SheetFrame title={wallet ? wallet.name : 'New wallet'} footer={<Button title={wallet ? 'Save' : 'Add wallet'} onPress={save} />}>
      <View style={{ alignItems: 'center', gap: 10, paddingBottom: 4 }}>
        <WalletCard kind={kind} width={150} caption={name} />
        {wallet?.balance < 0 ? <Note tone="warn">Overdrawn</Note> : null}
        {wallet?.balance === null ? <Note tone="warn">Balance unknown</Note> : null}
      </View>
      <Field label="Name" value={name} onChangeText={setName} placeholder="For example, Rainy day" />
      <Caps>Type</Caps>
      <KindChips value={kind} onChange={setKind} />
      <Muted>Money moved into a savings wallet counts as saved in your budget and analytics. You can change what it counts as below.</Muted>
      <AmountField label={wallet ? (negative ? 'Balance now (overdrawn)' : 'Balance now') : 'Starting balance'} value={Math.abs(balance ?? 0)} onChange={setBalance} currency={wallet?.currency ?? 'ISK'} />
      {wallet?.balance === null ? <Muted>The statement had no balance column, so enter what this account holds now.</Muted> : null}
      {wallet ? (
        <Muted>
          {wallet.source === 'bank' ? 'Synced from Íslandsbanki' : wallet.source === 'csv' ? 'Imported from CSV' : 'Kept by hand'}
          {wallet.last_synced_at ? `, last updated ${shortDate(wallet.last_synced_at.slice(0, 10))}` : ''}. Balance {wallet.balance === null ? 'unknown' : money(wallet.balance, wallet.currency)}
        </Muted>
      ) : null}
      {wallet ? (
        <View>
          <Row title="Money moved in counts as" subtitle={purposeText(wallet)} onPress={() => open('purpose', { id })} />
          <Row title="Interest or returns" subtitle={growthText(wallet)} last onPress={() => open('growth', { id })} />
        </View>
      ) : null}
      {files.length ? <Caps style={{ marginTop: 6 }}>Imported files</Caps> : null}
      {files.length ? (
        <View>
          {files.map((f, i) => (
            <Row
              key={f.id}
              title={f.filename}
              subtitle={plural(f.transaction_count, 'transaction')}
              last={i === files.length - 1}
              right={<LinkButton title="Delete" tone={color.bad} onPress={() => deleteFile(f)} />}
            />
          ))}
        </View>
      ) : null}
      {wallet ? <Button title="Delete wallet" kind="quiet" onPress={removeWallet} /> : null}
    </SheetFrame>
  );
}

export function TransferSheet() {
  const { db, today, act, closeSheet, money } = useApp();
  const wallets = getWallets(db);
  const [fromId, setFrom] = useState(wallets[0]?.id ?? null);
  const [toId, setTo] = useState(wallets[1]?.id ?? null);
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState(today);
  const [description, setDescription] = useState('');
  const currency = wallets.find((w) => w.id === fromId)?.currency ?? 'ISK';

  const save = async () => {
    if (await act(() => addTransfer(db, { fromId, toId, date, amountMinor: amount, description }), `Moved ${money(amount, currency)}`)) closeSheet();
  };
  if (wallets.length < 2) {
    return <SheetFrame title="Move money"><Body>You need two wallets to move money between them. Add another first.</Body></SheetFrame>;
  }
  return (
    <SheetFrame title="Move money" footer={<Button title="Move" onPress={save} />}>
      <AmountField label="Amount" value={amount} onChange={setAmount} currency={currency} autoFocus />
      <Caps>From</Caps>
      <WalletChips wallets={wallets} value={fromId} onChange={setFrom} />
      <Caps>To</Caps>
      <WalletChips wallets={wallets} value={toId} onChange={setTo} />
      <DateField label="Date" value={date} onChange={setDate} />
      <Field label="Note (optional)" value={description} onChangeText={setDescription} />
    </SheetFrame>
  );
}

// How a wallet grows: a savings account's interest, or the return you expect from funds and shares.
const GROWTH = [[null, 'Nothing'], ['interest', 'Interest'], ['market', 'Investments']];
// What a wallet's incoming transfers count as in the budget, in a few words.
export function purposeText(w) {
  const purpose = walletPurpose(w);
  if (!purpose) return 'Nothing: just a move between your wallets';
  return purpose === SAVINGS_CATEGORY ? 'Saved' : `Spent on ${purpose}`;
}

// Choosing what money moved into a wallet counts as: saved, a budget line such as School fees, or nothing.
export function PurposeSheet({ id }) {
  const { db, act, closeSheet } = useApp();
  const wallet = getWallets(db).find((w) => w.id === id);
  const [purpose, setPurpose] = useState(() => (wallet ? walletPurpose(wallet) ?? 'none' : 'none'));
  if (!wallet) return null;
  const lines = getCategories(db).filter((c) => c.kind === 'expense' && c.name !== SAVINGS_CATEGORY && c.name !== 'Uncategorized');
  const save = async () => {
    if (await act(() => setWalletPurpose(db, id, purpose), 'Saved. Your budget counts it from now on.')) closeSheet();
  };
  return (
    <SheetFrame title={wallet.name} footer={<Button title="Save" onPress={save} />}>
      <Body>When you move money into this wallet, the budget counts it as:</Body>
      <Chips>
        <Chip label="Saved" on={purpose === SAVINGS_CATEGORY} onPress={() => setPurpose(SAVINGS_CATEGORY)} />
        <Chip label="Nothing" on={purpose === 'none'} onPress={() => setPurpose('none')} />
      </Chips>
      <Caps>Or set aside for</Caps>
      <Chips>{lines.map((c) => <Chip key={c.name} label={c.name} on={purpose === c.name} onPress={() => setPurpose(c.name)} />)}</Chips>
      {purpose === SAVINGS_CATEGORY ? <Muted>It shows under Savings in your plan. Moving money back out takes it off again.</Muted> : null}
      {purpose === 'none' ? <Muted>Moving money in and out of this wallet doesn't touch your budget. What you buy from it still counts.</Muted> : null}
      {purpose !== 'none' && purpose !== SAVINGS_CATEGORY ? (
        <Muted>Money you move in counts as {purpose} in your plan, so it's covered as soon as it's set aside. Paying {purpose} from this wallet later isn't counted again.</Muted>
      ) : null}
    </SheetFrame>
  );
}

export function GrowthSheet({ id }) {
  const { db, act, closeSheet } = useApp();
  const wallet = getWallets(db).find((w) => w.id === id);
  const [kind, setKind] = useState(wallet?.growth_kind ?? null);
  const [text, setText] = useState(wallet?.growth_bp ? String(wallet.growth_bp / 100).replace('.', ',') : '');
  if (!wallet) return null;
  const rateBp = Math.round(Number(text.replace(',', '.').replace('%', '').trim() || 0) * 100);
  const save = async () => {
    if (await act(() => setWalletGrowth(db, id, { rateBp: kind ? rateBp : 0, kind }), 'Saved.')) closeSheet();
  };
  return (
    <SheetFrame title={wallet.name} footer={<Button title="Save" onPress={save} />}>
      <Caps>How it grows</Caps>
      <Chips even>{GROWTH.map(([k, label]) => <Chip key={label} label={label} on={kind === k} onPress={() => setKind(k)} />)}</Chips>
      {kind === 'interest' ? (
        <>
          <Field label="Interest a year, in %" value={text} onChangeText={setText} keyboardType="decimal-pad" placeholder="For example, 5,5" />
          <Muted>Your bank shows the rate for this account. Krona adds it monthly, compounding.</Muted>
        </>
      ) : null}
      {kind === 'market' ? (
        <>
          <Field label="Expected return a year, in %" value={text} onChangeText={setText} keyboardType="decimal-pad" placeholder="For example, 7" />
          <Chips even>{['4', '6', '8'].map((v) => <Chip key={v} label={`${v}%`} on={text === v} onPress={() => setText(v)} />)}</Chips>
          <Note tone="warn">
            Funds and shares go up and down. Broad index funds such as the S&P 500 have averaged around 10% a year over long periods, or 6 to 7% after inflation, with years of big falls along the way. The forecast assumes a steady rate, which real markets never give.
          </Note>
        </>
      ) : null}
      {kind === null ? <Muted>The forecast keeps this wallet's money as it is.</Muted> : null}
    </SheetFrame>
  );
}
