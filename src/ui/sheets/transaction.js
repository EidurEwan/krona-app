import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { EXCLUDED_FROM_TOTALS, splitMerchant } from '../../core/categorize.js';
import { createRuleFrom, inTransaction, setCategory } from '../../core/db.js';
import { longDate, shortDate } from '../../core/dates.js';
import { unlinkTransfer } from '../../core/transfers.js';
import { addTransaction, createWallet, deleteEnteredTransaction, getCategories, getWallets, updateEnteredTransaction } from '../../core/wallets.js';
import { AmountField, Button, Chip, Chips, DateField, Field, LinkButton, Muted, Note, Receipt } from '../kit.js';
import { useApp } from '../store.js';
import { color, fonts } from '../theme.js';
import { SheetFrame } from './host.js';

export function CategoryGrid({ selected, onSelect, kinds = ['income', 'expense'] }) {
  const { db } = useApp();
  const list = getCategories(db).filter((c) => kinds.includes(c.kind));
  return (
    <Chips>
      {list.map((c) => <Chip key={c.name} label={c.name} icon={c.icon} on={selected === c.name} onPress={() => onSelect(c.name)} />)}
    </Chips>
  );
}

export function WalletChips({ wallets, value, onChange }) {
  return (
    <Chips>
      {wallets.map((w) => <Chip key={w.id} label={w.name} on={w.id === value} onPress={() => onChange(w.id)} />)}
    </Chips>
  );
}

// tx is a row from getTransactions; leave it out to enter a new one.
export function TransactionSheet({ tx }) {
  if (tx?.transfer_account) return <TransferDetails tx={tx} />;
  if (tx && !tx.external_id.startsWith('m:')) return <ImportedDetails tx={tx} />;
  return <EntryForm tx={tx} />;
}

function EntryForm({ tx }) {
  const { db, today, closeSheet, act, confirm, money } = useApp();
  const wallets = getWallets(db);
  const [direction, setDirection] = useState(tx && tx.amount_minor > 0 ? 'in' : 'out');
  const [amount, setAmount] = useState(tx ? Math.abs(tx.amount_minor) : 0);
  const [category, setCat] = useState(tx?.category ?? null);
  const [description, setDescription] = useState(tx?.description ?? '');
  const [details, setDetails] = useState(tx?.details ?? '');
  const [date, setDate] = useState(tx?.date ?? today);
  const [accountId, setAccountId] = useState(tx?.account_id ?? wallets[0]?.id ?? null);
  const currency = wallets.find((w) => w.id === accountId)?.currency ?? 'ISK';
  const touchesStatement = wallets.find((w) => w.id === accountId && w.source !== 'manual');

  const save = async () => {
    const worked = await act(() => {
      if (!amount) throw new Error('Enter an amount.');
      if (!category) throw new Error('Choose a category.');
      const signed = direction === 'in' ? amount : -amount;
      const wallet = accountId ?? createWallet(db, { name: 'Spending' });
      const fields = { accountId: wallet, date, amountMinor: signed, description, details, category };
      if (tx) updateEnteredTransaction(db, tx.id, fields);
      else addTransaction(db, fields);
    }, tx ? 'Saved.' : `Added ${money(amount, currency)}`);
    if (worked) closeSheet();
  };
  const remove = () => confirm({
    title: `Delete ${tx.description}?`,
    summary: 'This removes the transaction you entered.',
    button: 'Delete',
    run: async () => {
      if (await act(() => deleteEnteredTransaction(db, tx.id), 'Deleted.')) closeSheet();
    },
  });

  return (
    <SheetFrame
      title={tx ? 'Edit transaction' : 'New transaction'}
      footer={(
        <>
          <Button title={tx ? 'Save' : 'Add'} onPress={save} />
          {tx ? <Button title="Delete" kind="quiet" onPress={remove} /> : null}
        </>
      )}
    >
      <Chips>
        <Chip label="Money out" on={direction === 'out'} onPress={() => setDirection('out')} />
        <Chip label="Money in" on={direction === 'in'} onPress={() => setDirection('in')} />
      </Chips>
      <AmountField label="Amount" value={amount} onChange={setAmount} currency={currency} autoFocus={!tx} />
      <Field label="Description" value={description} onChangeText={setDescription} placeholder="For example, Bónus" />
      <Text style={s.label}>Category</Text>
      <CategoryGrid selected={category} onSelect={setCat} />
      <DateField label="Date" value={date} onChange={setDate} />
      {wallets.length ? <Text style={s.label}>Wallet</Text> : null}
      {wallets.length ? <WalletChips wallets={wallets} value={accountId} onChange={setAccountId} /> : <Muted>A wallet called Spending will be created for this.</Muted>}
      {touchesStatement ? <Muted>If this also turns up in a later statement for this wallet, it will be counted twice. Delete this entry after importing.</Muted> : null}
      <Field label="Note (optional)" value={details} onChangeText={setDetails} />
    </SheetFrame>
  );
}

function ImportedDetails({ tx }) {
  const { db, closeSheet, act, toast, bump, money, open } = useApp();
  const [category, setCat] = useState(tx.category);
  // The merchant's name up top; card, terminal or receipt numbers in small grey under it.
  const { name, reference } = splitMerchant(tx.description);

  const change = (next) => {
    const previous = category;
    setCat(next);
    let similar = 0;
    act(() => {
      const result = inTransaction(db, () => {
        const unlinked = next !== EXCLUDED_FROM_TOTALS && unlinkTransfer(db, tx.id);
        return { ...setCategory(db, tx.id, next), unlinked };
      });
      similar = result.similar;
    }).then((worked) => {
      if (!worked) setCat(previous);
      else if (similar > 0) {
        toast(`Also move ${similar} other "${name}" to ${next}?`, {
          label: 'Apply to all',
          run: () => {
            const { updated } = createRuleFrom(db, tx.id);
            bump();
            toast(`Updated ${updated} more. Future ones will follow.`);
          },
        });
      }
    });
  };

  return (
    <SheetFrame title={name} footer={<Button title="Done" onPress={closeSheet} />}>
      <Receipt
        title={name}
        note={reference}
        amount={`${tx.amount_minor > 0 ? '+' : ''}${money(tx.amount_minor, tx.currency)}`}
        rows={[['Wallet', tx.account], ['Date', longDate(tx.date)], ['Category', category], ...(tx.details ? [['Note', tx.details]] : [])]}
      />
      <Text style={s.label}>Category</Text>
      <CategoryGrid selected={category} onSelect={change} kinds={['income', 'expense', 'transfer']} />
      <LinkButton title="See all from this merchant" onPress={() => open('merchant', { descKey: tx.desc_key, name })} />
    </SheetFrame>
  );
}

function TransferDetails({ tx }) {
  const { db, closeSheet, act, money, confirm } = useApp();
  const entered = tx.external_id.startsWith('m:');
  const split = async () => {
    if (await act(() => { if (!inTransaction(db, () => unlinkTransfer(db, tx.id))) throw new Error('That transaction is not linked as a transfer.'); }, 'Unlinked. Both sides count towards your totals again.')) closeSheet();
  };
  const remove = () => confirm({
    title: 'Delete this transfer?',
    summary: 'Both sides of the transfer are removed.',
    button: 'Delete',
    run: async () => { if (await act(() => deleteEnteredTransaction(db, tx.id), 'Deleted.')) closeSheet(); },
  });
  return (
    <SheetFrame title="Transfer">
      <Receipt
        title={`${tx.account} → ${tx.transfer_account}`}
        amount={money(Math.abs(tx.amount_minor), tx.currency)}
        rows={[['Date', `${longDate(tx.date)}${tx.transfer_date !== tx.date ? ` · arrived ${shortDate(tx.transfer_date)}` : ''}`]]}
      />
      <Note>Transfers between your own wallets don't count as income or spending. Money moved into a savings wallet counts as saved.</Note>
      {entered
        ? <Button title="Delete transfer" kind="secondary" onPress={remove} />
        : <Button title="Not a transfer" kind="secondary" onPress={split} />}
    </SheetFrame>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: fonts.w400, fontSize: 13, color: color.ink2 },
});
