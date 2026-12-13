import { Stack } from 'expo-router/stack';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { colors } from '../components/ui';
import { DB_NAME, migrate } from '../db/schema';

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName={DB_NAME} onInit={migrate}>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="expense/[id]" options={{ title: 'Expense', presentation: 'modal' }} />
        <Stack.Screen name="person/[id]" options={{ title: 'Owes you' }} />
        <Stack.Screen name="scan" options={{ title: 'Check SMS' }} />
        <Stack.Screen name="archive/index" options={{ title: 'Past months' }} />
        <Stack.Screen name="archive/[month]" options={{ title: 'Backup' }} />
      </Stack>
    </SQLiteProvider>
  );
}
