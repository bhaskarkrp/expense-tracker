import { Tabs } from 'expo-router/tabs';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { AppState, Text } from 'react-native';
import { ExpenseCapture } from '../../../modules/expense-capture';
import { colors } from '../../components/ui';
import { countNewCaptures } from '../../db/repo';
import { emitDataChanged, onDataChanged } from '../../services/events';
import { syncCaptures } from '../../services/ingest';

const icon = (emoji: string) => ({ focused }: { focused: boolean }) =>
  <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{emoji}</Text>;

export default function TabsLayout() {
  const db = useSQLiteContext();
  const [newCount, setNewCount] = useState(0);

  useEffect(() => {
    let alive = true;
    const updateCount = () => countNewCaptures(db).then((n) => alive && setNewCount(n)).catch(() => {});
    const sync = async () => {
      const added = await syncCaptures(db).catch(() => 0);
      if (added > 0) emitDataChanged();
      updateCount();
    };
    sync();
    const appState = AppState.addEventListener('change', (s) => { if (s === 'active') sync(); });
    const capture = ExpenseCapture?.addListener('onCapture', sync);
    const off = onDataChanged(updateCount);
    return () => { alive = false; appState.remove(); capture?.remove(); off(); };
  }, [db]);

  return (
    <Tabs screenOptions={{
      tabBarActiveTintColor: colors.primary,
      headerStyle: { backgroundColor: colors.bg },
      headerShadowVisible: false,
      sceneStyle: { backgroundColor: colors.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: 'This month', tabBarLabel: 'Monthly', tabBarIcon: icon('📊') }} />
      <Tabs.Screen name="review" options={{
        title: 'New payments', tabBarLabel: 'Inbox', tabBarIcon: icon('📥'),
        tabBarBadge: newCount > 0 ? newCount : undefined,
      }} />
      <Tabs.Screen name="owed" options={{ title: 'Who owes you', tabBarLabel: 'Owed', tabBarIcon: icon('🤝') }} />
      <Tabs.Screen name="settings" options={{ title: 'Setup', tabBarLabel: 'Setup', tabBarIcon: icon('⚙️') }} />
    </Tabs>
  );
}
