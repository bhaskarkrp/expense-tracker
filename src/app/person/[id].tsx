import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Button, Card, colors, Empty, styles } from '../../components/ui';
import { listPeople, OpenSplit, openSplitsForPerson, settleAllForPerson, settleSplit } from '../../db/repo';
import { shortDate } from '../../lib/dates';
import { formatPaise } from '../../lib/money';
import { backupSoon } from '../../services/backup';
import { emitDataChanged } from '../../services/events';
import { expenseSubtitle, expenseTitle } from '../../lib/labels';

export default function PersonScreen() {
  const db = useSQLiteContext();
  const personId = Number(useLocalSearchParams<{ id: string }>().id);
  const [name, setName] = useState('');
  const [items, setItems] = useState<OpenSplit[]>([]);

  const load = useCallback(async () => {
    const [people, open] = await Promise.all([listPeople(db), openSplitsForPerson(db, personId)]);
    setName(people.find((p) => p.id === personId)?.name ?? '');
    setItems(open);
  }, [db, personId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const total = items.reduce((a, s) => a + s.amount_paise, 0);

  const settleOne = (s: OpenSplit) =>
    Alert.alert('Mark as paid?', `${name} paid you ${formatPaise(s.amount_paise)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Paid', onPress: async () => { await settleSplit(db, s.split_id); backupSoon(db); emitDataChanged(); load(); } },
    ]);

  const settleAll = () =>
    Alert.alert('Settle up?', `${name} paid you ${formatPaise(total)} in full`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Settled', onPress: async () => { await settleAllForPerson(db, personId); backupSoon(db); emitDataChanged(); load(); } },
    ]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: name || 'Owes you' }} />
      <Card>
        <Text style={styles.muted}>{name} owes you</Text>
        <Text style={styles.big}>{formatPaise(total)}</Text>
      </Card>
      {total > 0 && <Button title="Settle all" onPress={settleAll} />}
      <Card style={{ paddingVertical: 4 }}>
        {items.length === 0 ? <Empty text="All settled" /> : items.map((s, i) => (
          <Pressable key={s.split_id} onPress={() => settleOne(s)}
            style={[styles.row, { justifyContent: 'space-between', paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: colors.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text} numberOfLines={1}>{expenseTitle(s)}</Text>
              <Text style={styles.muted}>{expenseSubtitle(s) ? `${expenseSubtitle(s)} · ` : ''}{shortDate(s.occurred_at)} · tap when paid</Text>
            </View>
            <Text style={styles.amount}>{formatPaise(s.amount_paise)}</Text>
          </Pressable>
        ))}
      </Card>
    </ScrollView>
  );
}
