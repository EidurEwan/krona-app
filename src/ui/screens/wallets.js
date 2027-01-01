import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { netWorthHistory } from '../../core/analytics.js';
import { monthName, monthOf } from '../../core/dates.js';
import { getWallets, netWorth } from '../../core/wallets.js';
import { compact, LineChart } from '../charts.js';
import { BigAmount, Button, Card, Empty, Header, Muted, Page, Row, WalletCard } from '../kit.js';
import { useApp } from '../store.js';
import { color, space, type } from '../theme.js';

export function WalletsScreen() {
  const { db, version, currency, money, open, today } = useApp();
  const wallets = useMemo(() => getWallets(db), [db, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const worth = useMemo(() => netWorth(db, currency), [db, version, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  const history = useMemo(() => netWorthHistory(db, { end: monthOf(today), count: 12, currency }), [db, version, currency, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = worth.total - history[0].total;
  // A total for each kind with more than one wallet. With just one, its own row already says it.
  const totals = [['spending', worth.spending], ['savings', worth.savings]]
    .map(([kind, total]) => [kind, total, wallets.filter((w) => w.kind === kind && w.currency === currency && w.balance !== null).length])
    .filter(([, , count]) => count > 1);
  return (
    <View style={{ flex: 1, backgroundColor: color.page }}>
      <Header title="Wallets" />
      <Page>
        {wallets.length === 0 ? (
          <Empty title="No wallets yet" text="A wallet is any pot of money: a bank account, cash, or savings for something special.">
            <View style={{ marginTop: 8 }}><Button title="Add a wallet" onPress={() => open('wallet')} /></View>
          </Empty>
        ) : (
          <>
            <View style={s.top}>
              <WalletCard width={150} caption={`${wallets.length} wallet${wallets.length === 1 ? '' : 's'}`} />
              <Text style={s.topLabel}>Net worth</Text>
              <BigAmount text={money(worth.total)} size={32} />
              <Text style={[s.change, change < 0 && { color: color.ink2 }]}>{change > 0 ? '+' : ''}{money(change)} over 12 months</Text>
            </View>
            <View style={s.actions}>
              <View style={{ flex: 1 }}><Button title="Add wallet" kind="onPage" onPress={() => open('wallet')} /></View>
              <View style={{ flex: 1 }}><Button title="Move money" onPress={() => open('transfer')} /></View>
            </View>
            <Card rows title="Your wallets">
              {wallets.map((w, i) => {
                const kind = w.kind === 'savings' ? 'Savings' : w.kind === 'spending' ? 'Spending' : 'Other';
                return (
                <Row
                  key={w.id}
                  title={w.name}
                  // A wallet called "Savings" doesn't need "Savings" under it as well.
                  subtitle={w.balance === null || kind.toLowerCase() === w.name.trim().toLowerCase() ? undefined : kind}
                  left={<WalletCard kind={w.kind} />}
                  last={i === wallets.length - 1 && !totals.length}
                  onPress={() => open('wallet', { id: w.id })}
                  right={w.balance === null
                    ? <Text style={[s.value, { color: color.warn }]}>Set balance</Text>
                    : <Text style={[s.value, w.balance < 0 && { color: color.bad }]}>{money(w.balance, w.currency)}</Text>}
                />
                );
              })}
              {totals.length ? (
                <View style={s.totals}>
                  {totals.map(([kind, total, count]) => (
                    <View key={kind} style={s.total}>
                      <Muted>{count === 2 ? 'Both' : `All ${count}`} {kind} wallets</Muted>
                      <Text style={s.totalValue}>{money(total)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>
            <Card title="Net worth, last 12 months">
              <LineChart
                series={[{ name: 'Net worth', color: color.accent, values: history.map((h) => h.total) }]}
                labels={history.map((h) => monthName(h.month))}
                format={(v, axis) => (axis ? compact(v) : money(v))}
                label="Net worth for the last 12 months"
              />
            </Card>
          </>
        )}
      </Page>
    </View>
  );
}

const s = StyleSheet.create({
  top: { alignItems: 'center', paddingTop: space.xs, paddingBottom: space.sm },
  topLabel: { ...type.label, fontSize: 14, marginTop: space.lg },
  actions: { flexDirection: 'row', gap: space.md },
  value: type.amount,
  change: { ...type.label, color: color.accent, fontVariant: ['tabular-nums'] },
  totals: { gap: space.xs, paddingVertical: space.md },
  total: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  totalValue: { ...type.label, fontVariant: ['tabular-nums'] },
});
