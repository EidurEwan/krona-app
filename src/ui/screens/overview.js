import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { findInsights, forecastMonth } from '../../core/analytics.js';
import { consentState } from '../../core/autosync.js';
import { getSession, getTransactions } from '../../core/db.js';
import { skipSweep, sweepOffer, takeSweep } from '../../core/sweep.js';
import { longDate, monthName, shortDate } from '../../core/dates.js';
import { getWallets, netWorth } from '../../core/wallets.js';
import { AlertCard, Button, Caps, Card, Chip, ChipLine, Empty, Header, IconButton, LinkButton, MonthPager, Muted, Note, Page, Row, SearchBar } from '../kit.js';
import { FadeIn, Stagger } from '../motion.js';
import { useApp } from '../store.js';
import { space, type } from '../theme.js';
import { TxRow } from '../txrow.js';
import { WalletHero } from '../wallethero.js';
import { SaveTeaser, useSaving } from './save.js';
import { FilterNote, TotalsRow, useSummary } from './spending.js';

const SORTS = [['newest', 'Newest'], ['oldest', 'Oldest'], ['largest', 'Largest'], ['smallest', 'Smallest'], ['name', 'A–Z']];
const PAGE = 100;

function Welcome() {
  const { open } = useApp();
  return (
    <Empty title="Welcome to Krona" text="Bring in your transactions, or start by hand. Everything stays on this phone.">
      <View style={{ gap: 8, alignSelf: 'stretch', marginTop: 8 }}>
        <Button title="Import a bank statement" onPress={() => open('import')} />
        <Button title="Connect Íslandsbanki" kind="secondary" onPress={() => open('bank')} />
        <Button title="Add a transaction" kind="secondary" onPress={() => open('transaction')} />
        <Button title="Restore or try demo data" kind="quiet" onPress={() => open('data')} />
      </View>
    </Empty>
  );
}

// Bank access runs out after up to 90 days; a week before, and once it has, Overview says so.
function ConsentNote({ consent }) {
  const { open } = useApp();
  return (
    <AlertCard title={consent.expired ? 'Bank access has ended' : 'Bank access ends soon'} onPress={() => open('bank')}>
      {consent.expired
        ? 'New transactions stop coming in until you reconnect Íslandsbanki. Your history is kept.'
        : `Reconnect Íslandsbanki within ${consent.daysLeft === 1 ? 'a day' : `${consent.daysLeft} days`} to keep syncing.`}
    </AlertCard>
  );
}

// Once a month is over, an offer to move what's left of it into savings.
function SweepCard({ offer }) {
  const { db, today, money, act } = useApp();
  const take = () => act(() => takeSweep(db, offer, today), offer.byHand
    ? `Moved ${money(offer.amount)} to ${offer.intoName}.`
    : `Krona will spot it in ${offer.intoName} on the next sync.`);
  return (
    <Card title={`${monthName(offer.month)} is done`} icon="leaf">
      <Text style={s.sweepText}>{money(offer.amount)} is left over. Move it into {offer.intoName}?</Text>
      {offer.byHand ? null : (
        <Muted style={{ marginTop: 4 }}>Krona only reads your bank, so move it from {offer.fromName} in your bank app. It still counts as {monthName(offer.month)}&apos;s saving.</Muted>
      )}
      <View style={s.sweepActions}>
        <View style={{ flex: 1 }}><Button title={offer.byHand ? 'Move it' : "I've moved it"} onPress={take} /></View>
        <View style={{ flex: 1 }}><Button title="Not now" kind="secondary" onPress={() => act(() => skipSweep(db, offer.month))} /></View>
      </View>
    </Card>
  );
}

function OverviewTab() {
  const { db, version, overviewMonth, currency, accountId, categories, today, money, open, setBudgetSegment } = useApp();
  const summary = useSummary();
  const saving = useSaving();
  const consent = useMemo(() => consentState(getSession(db)), [db, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const offer = useMemo(() => sweepOffer(db, { today, currency }), [db, version, today, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  const { insights, forecast } = useMemo(() => {
    const args = { month: overviewMonth, today, currency, accountId };
    return {
      insights: findInsights(db, args, money),
      forecast: forecastMonth(db, args),
    };
  }, [db, version, overviewMonth, currency, accountId, today, money]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    // On opening, the cards rise in one after another under the wallet.
    // Each is left out here when it has nothing to show: an empty one would still leave a gap.
    <Stagger start={220}>
      {consent?.expired || consent?.soon ? <ConsentNote consent={consent} /> : null}
      <TotalsRow summary={summary} />
      {offer ? <SweepCard offer={offer} /> : null}
      {categories ? <FilterNote /> : null}
      {saving.ways.length ? <SaveTeaser saving={saving} onOpen={() => { setBudgetSegment('Save'); router.navigate('/budget'); }} /> : null}
      {insights.length ? (
        <Card title="Worth a look" icon="mail" meta={shortDate(today)}>
          <View style={{ gap: 10 }}>
            {insights.map((n) => <Note key={n.text} tone={n.tone}>{n.text}</Note>)}
          </View>
        </Card>
      ) : null}
      {forecast.due.length ? (
        <Card rows title="Coming up" action={<LinkButton title="All" onPress={() => open('subscriptions')} />}>
          {forecast.due.slice(0, 5).map((d, i, list) => (
            <Row key={`${d.key}${d.date}`} title={d.name} subtitle={`About ${shortDate(d.date)}`} last={i === list.length - 1} right={<Text style={s.amount}>{money(d.amount)}</Text>} />
          ))}
        </Card>
      ) : null}
    </Stagger>
  );
}

function ListTab({ q }) {
  const { db, version, overviewMonth, currency, categories, accountId } = useApp();
  const [sort, setSort] = useState('newest');
  const [limit, setLimit] = useState(PAGE);
  const { rows, total } = useMemo(() => {
    if (categories?.size === 0) return { rows: [], total: 0 };
    return getTransactions(db, {
      month: q.trim() ? null : overviewMonth, // Searching looks through everything.
      currency,
      categories: [...(categories ?? [])],
      accountId,
      q: q.trim() || null,
      sort,
      limit,
    });
  }, [db, version, overviewMonth, currency, categories, accountId, q, sort, limit]); // eslint-disable-line react-hooks/exhaustive-deps

  const byDate = sort === 'newest' || sort === 'oldest';
  const groups = [];
  for (const tx of rows) {
    if (byDate && groups.at(-1)?.date === tx.date) groups.at(-1).items.push(tx);
    else if (byDate) groups.push({ date: tx.date, items: [tx] });
    else if (groups.length) groups[0].items.push(tx);
    else groups.push({ date: null, items: [tx] });
  }
  return (
    <>
      <ChipLine>{SORTS.map(([key, label]) => <Chip key={key} label={label} on={sort === key} onPress={() => setSort(key)} />)}</ChipLine>
      <FilterNote />
      {rows.length === 0 ? (
        <Empty
          title={q ? 'No matches' : categories?.size === 0 ? 'Nothing ticked' : 'No transactions… yet.'}
          text={q ? 'Try a different word.' : categories?.size === 0 ? 'Tick at least one category to see transactions.' : 'Your transactions will be listed here. Add one with the + at the top.'}
        />
      ) : (
        <>
          {groups.map((g) => (
            <View key={g.date ?? 'all'} style={{ gap: 6 }}>
              {g.date ? <Caps>{longDate(g.date)}</Caps> : null}
              <Card rows>
                {g.items.map((tx, i) => <TxRow key={tx.id} tx={tx} last={i === g.items.length - 1} showDate={!byDate} />)}
              </Card>
            </View>
          ))}
          {total > rows.length ? <Button title={`Show more (${total - rows.length} left)`} kind="onPage" onPress={() => setLimit(limit + PAGE)} /> : null}
        </>
      )}
    </>
  );
}

export function OverviewScreen() {
  const { db, version, hasData, overviewMonth, setOverviewMonth, open, accountId, currency, money } = useApp();
  const [segment, setSegment] = useState('Overview');
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const wallets = useMemo(() => getWallets(db), [db, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const wallet = wallets.find((w) => w.id === accountId);
  const balance = useMemo(() => (wallet ? wallet.balance : netWorth(db, currency).total), [db, version, wallet, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  const filter = () => open('filter', { withCategories: true });
  const changeSegment = (next) => {
    setSegment(next);
    if (next !== 'Transactions') { setSearching(false); setQ(''); }
  };
  const { total } = useMemo(() => getTransactions(db, { month: overviewMonth, limit: 1 }), [db, version, overviewMonth]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1 }}>
      <Header
        top={(
          <SearchBar
            placeholder="Search all transactions"
            value={q}
            onChangeText={setQ}
            active={searching}
            onActivate={() => { setSearching(true); setSegment('Transactions'); }}
            onCancel={() => { setSearching(false); setQ(''); }}
          >
            <IconButton name="options-outline" label="Filter" onPress={filter} />
            {segment !== 'Overview' ? <IconButton name="add" label="Add transaction" onPress={() => open('transaction')} /> : null}
          </SearchBar>
        )}
        segments={['Overview', 'Transactions']}
        segment={segment}
        onSegment={changeSegment}
      />
      <Page>
        {hasData || wallets.length ? (
          <>
            {segment === 'Overview' ? (
              // The wallet springs up into place. It moves without fading, for the glass's sake.
              <FadeIn intro fade={false} distance={36} scale={0.92} duration={520} delay={60}>
              <WalletHero
                label={wallet?.name ?? 'All wallets'}
                amount={balance === null ? 'Balance unknown' : money(balance)}
                onAdd={() => open('transaction')}
                onSwitch={filter}
              />
              </FadeIn>
            ) : null}
            {q.trim() ? null : <FadeIn intro delay={150} distance={14}><MonthPager month={overviewMonth} onChange={setOverviewMonth} subtitle={total ? `${total} transaction${total === 1 ? '' : 's'}` : 'No transactions'} /></FadeIn>}
            <FadeIn key={segment} style={{ gap: space.lg }}>
              {segment === 'Overview' ? <OverviewTab /> : null}
              {segment === 'Transactions' ? <ListTab q={q} /> : null}
            </FadeIn>
          </>
        ) : <Welcome />}
      </Page>
    </View>
  );
}

const s = StyleSheet.create({
  amount: type.amount,
  sweepText: type.body,
  sweepActions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
