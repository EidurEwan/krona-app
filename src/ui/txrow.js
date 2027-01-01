import { StyleSheet, Text } from 'react-native';
import { merchantName } from '../core/categorize.js';
import { shortDate } from '../core/dates.js';
import { CategoryIcon, IconCircle, Row, useCategoryMap } from './kit.js';
import { useApp } from './store.js';
import { color, type } from './theme.js';

export function TxRow({ tx, last, showDate = true }) {
  const { money, open } = useApp();
  const categories = useCategoryMap();
  const transfer = Boolean(tx.transfer_account);
  const sub = transfer
    ? [showDate && shortDate(tx.date), 'Transfer'].filter(Boolean).join(' · ')
    : [showDate && shortDate(tx.date), tx.category, tx.account].filter(Boolean).join(' · ');
  return (
    <Row
      title={transfer ? `${tx.account} → ${tx.transfer_account}` : merchantName(tx.description)}
      subtitle={sub}
      last={last}
      left={transfer ? <IconCircle name="swap-horizontal" /> : <CategoryIcon category={categories.get(tx.category)} />}
      onPress={() => open('transaction', { tx })}
      right={(
        <Text style={[s.amount, !transfer && tx.amount_minor > 0 && { color: color.good }]}>
          {!transfer && tx.amount_minor > 0 ? '+' : ''}{money(transfer ? Math.abs(tx.amount_minor) : tx.amount_minor, tx.currency)}
        </Text>
      )}
    />
  );
}

const s = StyleSheet.create({
  amount: type.amount,
});
