import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { Card, colors, Empty, styles } from '../../components/ui';
import { monthLabel } from '../../lib/dates';
import { listBackupMonths } from '../../services/backup';

/** Months found in the backup folder: read straight from the files, not the app database. */
export default function ArchiveList() {
  const db = useSQLiteContext();
  const [months, setMonths] = useState<string[] | null>(null);

  useFocusEffect(useCallback(() => {
    listBackupMonths(db).then(setMonths).catch(() => setMonths([]));
  }, [db]));

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.muted}>Read from the files in your backup folder.</Text>
      <Card style={{ paddingVertical: 4 }}>
        {months === null ? <Empty text="Reading folder…" /> : months.length === 0 ? <Empty text="No backup files yet" /> :
          months.map((m, i) => (
            <Pressable key={m} onPress={() => router.push(`/archive/${m}`)}
              style={{ paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
              <Text style={styles.text}>{monthLabel(m)}</Text>
              <Text style={styles.muted}>{m}.json</Text>
            </Pressable>
          ))}
      </Card>
    </ScrollView>
  );
}
