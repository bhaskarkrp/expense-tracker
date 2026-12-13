import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Card, colors, Empty, styles } from '../../components/ui';
import { balances, PersonBalance } from '../../db/repo';
import { formatPaise } from '../../lib/money';

export default function OwedScreen() {
  const db = useSQLiteContext();
  const [rows, setRows] = useState<PersonBalance[]>([]);

  useFocusEffect(useCallback(() => { balances(db).then(setRows); }, [db]));

  const total = rows.reduce((a, r) => a + r.owed, 0);
  const owing = rows.filter((r) => r.owed > 0);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Card>
        <Text style={styles.muted}>Total owed to you</Text>
        <Text style={styles.big}>{formatPaise(total)}</Text>
      </Card>
      <Card style={{ paddingVertical: 4 }}>
        {owing.length === 0 ? <Empty text="Nobody owes you anything 🎉" /> : owing.map((r, i) => (
          <Pressable key={r.person_id} onPress={() => router.push(`/person/${r.person_id}`)}
            style={[styles.row, { justifyContent: 'space-between', paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: colors.border }]}>
            <View>
              <Text style={styles.text}>{r.name}</Text>
              <Text style={styles.muted}>{r.count} unsettled</Text>
            </View>
            <Text style={[styles.amount, { color: colors.success }]}>{formatPaise(r.owed)}</Text>
          </Pressable>
        ))}
      </Card>
    </ScrollView>
  );
}
