import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { ExpenseCapture } from '../../modules/expense-capture';
import { Button, Card, Chip, colors, Empty, Segmented, styles } from '../components/ui';
import { currentMonthKey, monthKey, monthLabel, shiftMonth, shortDate, toLocalStamp } from '../lib/dates';
import { formatPaise } from '../lib/money';
import { ignoreReasonLabel, type IgnoreReason } from '../lib/parser';
import { emitDataChanged } from '../services/events';
import { captureAvailable, hasSmsPermission } from '../services/ingest';
import { forceToInbox, scanMessages, type ScanItem, type ScanStatus } from '../services/ingestCore';

type Range = 'this' | 'last' | 'three';

const LABEL: Record<ScanStatus, { text: string; color: string }> = {
  logged: { text: '✅ Logged', color: colors.success },
  inbox: { text: '📥 In Inbox', color: colors.primary },
  duplicate: { text: '🔁 Same payment as another message', color: colors.muted },
  ignored: { text: '🚫 You marked "Not an expense"', color: colors.muted },
  skipped: { text: '⏭️ Skipped', color: colors.warn },
  not_payment: { text: '— Not a payment', color: colors.muted },
};

const FILTERS: { key: 'all' | ScanStatus | 'debits'; label: string }[] = [
  { key: 'debits', label: 'Payments' },
  { key: 'logged', label: 'Logged' },
  { key: 'inbox', label: 'In Inbox' },
  { key: 'skipped', label: 'Skipped' },
  { key: 'not_payment', label: 'Not payments' },
  { key: 'all', label: 'All' },
];

const DEBIT_STATUSES: ScanStatus[] = ['logged', 'inbox', 'duplicate', 'ignored'];

export default function ScanScreen() {
  const db = useSQLiteContext();
  const [range, setRange] = useState<Range>('this');
  const [items, setItems] = useState<ScanItem[] | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('debits');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const months = range === 'this' ? [currentMonthKey()]
    : range === 'last' ? [shiftMonth(currentMonthKey(), -1)]
    : [0, -1, -2].map((d) => shiftMonth(currentMonthKey(), d));

  const scan = useCallback(async () => {
    setError(null);
    if (!captureAvailable()) return setError('Only works in the installed Android app.');
    if (!(await hasSmsPermission())) return setError('SMS permission is off. Turn it on in Setup.');
    setBusy(true);
    try {
      const oldest = months[months.length - 1];
      const [y, m] = oldest.split('-').map(Number);
      const since = new Date(y, m - 1, 1).getTime() - 1;
      const inbox = await ExpenseCapture!.readSmsInbox(since, 5000);
      const all = await scanMessages(db, inbox);
      setItems(all.filter((i) => months.includes(monthKey(toLocalStamp(new Date(i.timestamp))))));
      emitDataChanged();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, range]);

  useEffect(() => { scan(); }, [scan]);

  const shown = (items ?? []).filter((i) =>
    filter === 'all' ? true : filter === 'debits' ? DEBIT_STATUSES.includes(i.status) : i.status === filter);

  const count = (s: ScanStatus) => (items ?? []).filter((i) => i.status === s).length;
  const debits = (items ?? []).filter((i) => i.status === 'logged' || i.status === 'inbox');
  const debitTotal = debits.reduce((a, i) => a + i.amountPaise, 0);
  const loggedTotal = (items ?? []).filter((i) => i.status === 'logged').reduce((a, i) => a + i.amountPaise, 0);

  const open = (i: ScanItem) => {
    const actions: { text: string; style?: 'cancel'; onPress?: () => void }[] = [{ text: 'Close', style: 'cancel' }];
    if (i.status === 'inbox') actions.push({ text: 'Log it now', onPress: () => router.push(`/expense/new?capture=${i.captureId}&split=0`) });
    if (i.status === 'logged' && i.expenseId) actions.push({ text: 'Open expense', onPress: () => router.push(`/expense/${i.expenseId}`) });
    if (i.status === 'skipped' || i.status === 'not_payment' || i.status === 'ignored') {
      actions.push({ text: 'It IS a payment: add to Inbox', onPress: async () => { await forceToInbox(db, i); emitDataChanged(); scan(); } });
    }
    const why = i.reason ? `\n\nWhy: ${ignoreReasonLabel(i.reason as IgnoreReason)}` : '';
    Alert.alert(`${i.sender} · ${shortDate(toLocalStamp(new Date(i.timestamp)))}`, i.body + why, actions);
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Segmented value={range} onChange={setRange} options={[
        { value: 'this', label: monthLabel(currentMonthKey()) },
        { value: 'last', label: monthLabel(shiftMonth(currentMonthKey(), -1)) },
        { value: 'three', label: '3 months' },
      ]} />

      {error && <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}><Text style={styles.text}>{error}</Text></Card>}

      {busy ? (
        <Card style={{ alignItems: 'center', gap: 8 }}>
          <ActivityIndicator />
          <Text style={styles.muted}>Reading your SMS on the phone…</Text>
        </Card>
      ) : items && (
        <Card style={{ gap: 4 }}>
          <Text style={styles.muted}>Bank payment messages found</Text>
          <Text style={styles.big}>{debits.length} · {formatPaise(debitTotal, { showPaise: false })}</Text>
          <Text style={styles.text}>✅ {count('logged')} logged ({formatPaise(loggedTotal, { showPaise: false })})</Text>
          <Text style={styles.text}>📥 {count('inbox')} waiting in Inbox{count('inbox') ? ' (tap to log)' : ''}</Text>
          <Text style={styles.muted}>
            🔁 {count('duplicate')} duplicates · ⏭️ {count('skipped')} skipped (card bills, failed, reminders) · {count('not_payment')} other bank SMS (money received, promos)
          </Text>
          {count('inbox') > 0 && <View style={{ marginTop: 8 }}><Button title="Go to Inbox" onPress={() => router.navigate('/review')} /></View>}
        </Card>
      )}

      <View style={styles.wrap}>
        {FILTERS.map((f) => <Chip key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />)}
      </View>

      <Card style={{ paddingVertical: 4 }}>
        {!busy && shown.length === 0 ? <Empty text={items ? 'Nothing here' : ''} /> : shown.map((i, n) => (
          <Pressable key={`${i.timestamp}-${n}`} onPress={() => open(i)}
            style={{ paddingVertical: 10, borderTopWidth: n ? 1 : 0, borderColor: colors.border, gap: 2 }}>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <Text style={[styles.text, { flex: 1 }]} numberOfLines={1}>{i.merchant || i.sender}</Text>
              <Text style={styles.amount}>{i.amountPaise ? formatPaise(i.amountPaise) : ''}</Text>
            </View>
            <Text style={styles.muted} numberOfLines={1}>{shortDate(toLocalStamp(new Date(i.timestamp)))} · {i.sender}</Text>
            <Text style={{ fontSize: 12, color: LABEL[i.status].color }}>
              {LABEL[i.status].text}{i.reason && i.status !== 'logged' ? ` · ${ignoreReasonLabel(i.reason as IgnoreReason)}` : ''}
            </Text>
          </Pressable>
        ))}
      </Card>
      <Text style={[styles.muted, { textAlign: 'center' }]}>Tap any message to see the full SMS. Nothing leaves the phone.</Text>
    </ScrollView>
  );
}
