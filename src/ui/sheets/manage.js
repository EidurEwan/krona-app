import { useState } from 'react';
import { GROUPS } from '../../core/categorize.js';
import { exportBackup, restoreBackup, transactionsCsv } from '../../core/backup.js';
import { countTransactions } from '../../core/db.js';
import { loadDemoData } from '../../core/demo.js';
import { addCategory, deleteCategory, deleteRule, getCategories, getRules, getWallets } from '../../core/wallets.js';
import { resetEverything } from '../bank.js';
import { bytesToText, pickFile, shareTextFile } from '../files.js';
import { Body, Button, Caps, CategoryIcon, Chip, Chips, Field, LinkButton, Muted, Note, Row } from '../kit.js';
import { useApp } from '../store.js';
import { color } from '../theme.js';
import { SheetFrame } from './host.js';

const ICONS = ['pricetag', 'paw', 'gift', 'barbell', 'book', 'shirt', 'game-controller', 'color-palette', 'people', 'medkit', 'hammer', 'beer'];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function CategoriesSheet() {
  const { db, act, confirm } = useApp();
  const [name, setName] = useState('');
  const [head, setHead] = useState('Lifestyle');
  const [icon, setIcon] = useState('pricetag');
  const list = getCategories(db).filter((c) => c.kind !== 'transfer');
  const add = async () => {
    if (await act(() => addCategory(db, { name, head, icon }), 'Category added.')) setName('');
  };
  return (
    <SheetFrame title="Categories">
      <Field label="New category" value={name} onChangeText={setName} placeholder="For example, Dog" />
      <Caps>Head category</Caps>
      <Chips>{GROUPS.map((g) => <Chip key={g} label={g} on={g === head} onPress={() => setHead(g)} />)}</Chips>
      <Caps>Icon</Caps>
      <Chips>{ICONS.map((i) => <Chip key={i} icon={i} on={i === icon} onPress={() => setIcon(i)} />)}</Chips>
      <Button title="Add category" onPress={add} disabled={!name.trim()} />
      <Caps style={{ marginTop: 8 }}>Your categories</Caps>
      {list.map((c, i) => (
        <Row
          key={c.name}
          title={c.name}
          subtitle={c.head}
          left={<CategoryIcon category={c} />}
          last={i === list.length - 1}
          right={c.builtin ? null : (
            <LinkButton
              title="Delete"
              tone={color.bad}
              onPress={() => confirm({
                title: `Delete ${c.name}?`,
                summary: 'Its transactions move to Uncategorized, so your totals stay right.',
                button: 'Delete',
                run: () => act(() => deleteCategory(db, c.name), 'Deleted.'),
              })}
            />
          )}
        />
      ))}
    </SheetFrame>
  );
}

export function RulesSheet() {
  const { db, act } = useApp();
  const rules = getRules(db);
  return (
    <SheetFrame title="Category rules">
      <Muted>When you apply a correction to all matching transactions, a rule remembers it for future imports. Deleting a rule leaves past transactions as they are.</Muted>
      {rules.length === 0 ? <Body>No rules yet.</Body> : null}
      {rules.map((r, i) => (
        <Row
          key={r.pattern}
          title={r.pattern}
          subtitle={r.category}
          last={i === rules.length - 1}
          right={<LinkButton title="Delete" tone={color.bad} onPress={() => act(() => deleteRule(db, r.pattern), 'Rule deleted.')} />}
        />
      ))}
    </SheetFrame>
  );
}

export function DataSheet() {
  const { db, act, confirm, toast, today, closeAll, setOverviewMonth, setAccountId, setCategories, setBudgetMonth } = useApp();
  const count = countTransactions(db);
  const empty = count === 0 && getWallets(db).length === 0;

  const share = async (name, text, mime) => {
    try {
      await shareTextFile(name, text, mime);
    } catch (err) {
      toast(err.message);
    }
  };
  const clearViews = () => {
    setOverviewMonth(null);
    setBudgetMonth(null);
    setAccountId(null);
    setCategories(null);
  };
  const restore = async () => {
    const picked = await pickFile();
    if (!picked) return;
    let backup;
    try {
      backup = JSON.parse(bytesToText(picked.bytes));
      if (backup?.app !== 'krona' || !backup.tables?.accounts) throw new Error();
    } catch {
      toast("That file isn't a Krona backup.");
      return;
    }
    confirm({
      title: 'Replace everything with this backup?',
      summary: `This replaces what's on this phone with ${plural(backup.tables.transactions?.length ?? 0, 'transaction')} from ${picked.name}.`,
      note: "What's here now can't be recovered unless you've exported it first.",
      button: 'Restore',
      run: async () => {
        clearViews();
        if (await act(() => restoreBackup(db, backup), (r) => `Restored ${plural(r.transactions, 'transaction')}.`)) closeAll();
      },
    });
  };
  const reset = () => confirm({
    title: 'Delete all data?',
    summary: `This deletes ${plural(count, 'transaction')}, your wallets, budgets, goals, category corrections and any bank connection.`,
    note: "This can't be undone. Your Enable Banking setup is kept, so you can connect again.",
    button: 'Delete everything',
    run: async () => {
      clearViews();
      const worked = await act(() => resetEverything(db), ({ bankSessionEnded }) => (bankSessionEnded
        ? 'All data deleted.'
        : "Your data is deleted, but the bank connection couldn't be ended from here. It stops when the consent expires, or you can withdraw it with Íslandsbanki."));
      if (worked) closeAll();
    },
  });

  return (
    <SheetFrame title="Backup & data">
      <Note>Everything lives only on this phone. Nothing is uploaded, so a lost phone means lost data unless you keep a backup.</Note>
      <Button title="Save a full backup" kind="secondary" onPress={() => share(`krona-backup-${today}.json`, JSON.stringify(exportBackup(db)), 'application/json')} />
      <Button title="Export transactions as CSV" kind="secondary" onPress={() => share(`krona-transactions-${today}.csv`, transactionsCsv(db), 'text/csv')} />
      <Button title="Restore from a backup" kind="secondary" onPress={restore} />
      <Muted>A backup from the desktop app restores here too. Backups aren't encrypted, so treat them like bank statements.</Muted>
      {empty ? (
        <Button
          title="Try with demo data"
          kind="secondary"
          onPress={async () => {
            clearViews();
            if (await act(() => loadDemoData(db, today), 'Demo data loaded. It\'s all made up, and Reset removes it.')) closeAll();
          }}
        />
      ) : null}
      {!empty ? <Button title="Delete all data" kind="quiet" onPress={reset} /> : null}
    </SheetFrame>
  );
}
