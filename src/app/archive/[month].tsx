import { Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Card, colors, Empty, SectionTitle, styles } from '../../components/ui';
import { monthLabel, shortDate } from '../../lib/dates';
import { formatPaise } from '../../lib/money';
import { type MonthBackup, readBackupMonth } from '../../services/backup';
import { expenseSubtitle, expenseTitle } from '../../lib/labels';

export default function ArchiveMonth() {
  const db = useSQLiteContext();
  const { month } = useLocalSearchParams<{ month: string }>();
  const [data, setData] = useState<MonthBackup | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readBackupMonth(db, month).then(setData).catch((e) => setError(String(e?.message ?? e)));
  }, [db, month]);

  const byCat = new Map<string, number>();
  for (const e of data?.expenses ?? []) {
    const k = `${e.category_icon ?? '❔'} ${e.category ?? 'Uncategorised'}`;
    byCat.set(k, (byCat.get(k) ?? 0) + e.my_share_paise);
  }
  const total = [...byCat.values()].reduce((a, b) => a + b, 0);
  const owed = (data?.expenses ?? []).flatMap((e) => e.splits).filter((s) => !s.settled_at);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: `${monthLabel(month)} (backup)` }} />
      {error ? <Card><Text style={{ color: colors.danger }}>{error}</Text></Card> :
        data === undefined ? <Empty text="Reading…" /> : data === null ? <Empty text="File not found" /> : (
        <>
          <Card>
            <Text style={styles.muted}>My spend</Text>
            <Text style={styles.big}>{formatPaise(total, { showPaise: false })}</Text>
            <Text style={styles.muted}>{data.expenses.length} expenses · saved {shortDate(data.exportedAt)}</Text>
          </Card>
          <SectionTitle>By category</SectionTitle>
          <Card style={{ gap: 6 }}>
            {[...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <View key={k} style={[styles.row, { justifyContent: 'space-between' }]}>
                <Text style={styles.text}>{k}</Text><Text style={styles.amount}>{formatPaise(v, { showPaise: false })}</Text>
              </View>
            ))}
          </Card>
          {owed.length > 0 && (
            <>
              <SectionTitle>Unsettled at backup time</SectionTitle>
              <Card style={{ gap: 6 }}>
                {owed.map((s, i) => (
                  <View key={i} style={[styles.row, { justifyContent: 'space-between' }]}>
                    <Text style={styles.text}>{s.person}</Text><Text style={styles.amount}>{formatPaise(s.amount_paise)}</Text>
                  </View>
                ))}
              </Card>
            </>
          )}
          <SectionTitle>Expenses</SectionTitle>
          <Card style={{ paddingVertical: 4 }}>
            {data.expenses.slice().reverse().map((e, i) => (
              <View key={e.id} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <Text style={[styles.text, { flex: 1 }]} numberOfLines={1}>{e.category_icon ?? '❔'} {expenseTitle(e)}</Text>
                  <Text style={styles.amount}>{formatPaise(e.my_share_paise)}</Text>
                </View>
                <Text style={styles.muted}>
                  {expenseSubtitle(e) ? `${expenseSubtitle(e)} · ` : ''}{shortDate(e.occurred_at)}{e.splits.length ? ` · of ${formatPaise(e.total_paise)} with ${e.splits.map((s) => s.person).join(', ')}` : ''}
                </Text>
              </View>
            ))}
          </Card>
        </>
      )}
    </ScrollView>
  );
}
