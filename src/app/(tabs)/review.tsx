import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, BackHandler, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { BulkLogSheet, type BulkLogChoice } from '../../components/BulkLogSheet';
import { Button, Card, colors, Empty, SectionTitle, styles } from '../../components/ui';
import {
  Capture, confirmExpense, ignoreAllNewCaptures, ignoreCaptures, listCaptures, logCapturesBulk,
  pendingExpensesWithAmount, setCaptureStatus,
} from '../../db/repo';
import { monthKey, shortDate } from '../../lib/dates';
import { formatPaise } from '../../lib/money';
import { ignoreReasonLabel, type IgnoreReason } from '../../lib/parser';
import { backupSoon } from '../../services/backup';
import { emitDataChanged, useDataVersion } from '../../services/events';
import { captureAvailable, syncCaptures } from '../../services/ingest';
import { expenseTitle } from '../../lib/labels';

const sourceLabel = (c: Pick<Capture, 'source' | 'bank'>) => {
  if (c.source.startsWith('notification:')) {
    const pkg = c.source.slice(13);
    const apps: Record<string, string> = {
      'com.google.android.apps.nbu.paisa.user': 'Google Pay', 'com.phonepe.app': 'PhonePe', 'net.one97.paytm': 'Paytm',
      'indwin.c3.shareapp': 'slice', 'com.dreamplug.androidapp': 'CRED', 'in.org.npci.upiapp': 'BHIM',
    };
    return apps[pkg] ?? c.bank ?? 'App';
  }
  return `${c.bank ?? 'Bank'} SMS`;
};

export default function ReviewScreen() {
  const db = useSQLiteContext();
  const version = useDataVersion();
  const [items, setItems] = useState<Capture[]>([]);
  const [skipped, setSkipped] = useState<Capture[]>([]);
  const [showSkipped, setShowSkipped] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [sheet, setSheet] = useState<'me' | 'split' | null>(null);

  const toggle = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const stopSelecting = () => { setSelecting(false); setSelected([]); };

  // Phone's Back button leaves selection mode first.
  useFocusEffect(useCallback(() => {
    if (!selecting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { stopSelecting(); return true; });
    return () => sub.remove();
  }, [selecting]));

  const load = useCallback(async () => {
    const [n, s] = await Promise.all([listCaptures(db, 'new'), listCaptures(db, 'auto_ignored', 50)]);
    setItems(n);
    setSkipped(s);
  }, [db]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load, version]));

  const refresh = async () => {
    setRefreshing(true);
    await syncCaptures(db).catch(() => 0);
    emitDataChanged();
    await load();
    setRefreshing(false);
  };

  const done = (c: Capture) => {
    backupSoon(db, [monthKey(c.occurred_at)]);
    emitDataChanged();
    load();
  };

  // Opens the expense screen pre-filled, with splitting off, so category and title can be set.
  const justMe = (c: Capture) => router.push(`/expense/new?capture=${c.id}&split=0`);

  const ignore = async (c: Capture) => {
    await setCaptureStatus(db, c.id, 'ignored');
    done(c);
  };

  const linkToPending = async (c: Capture) => {
    const pending = await pendingExpensesWithAmount(db, c.amount_paise);
    if (!pending.length) return Alert.alert('No pending entry', `You have no unconfirmed expense of ${formatPaise(c.amount_paise)}.`);
    Alert.alert('Which entry is this?', 'This payment will confirm the entry you added by hand.', [
      ...pending.slice(0, 3).map((p) => ({
        text: `${expenseTitle(p)} · ${shortDate(p.occurred_at)}`,
        onPress: async () => {
          await confirmExpense(db, p.id, { ref: c.ref, bank: c.bank, merchant: c.merchant });
          await setCaptureStatus(db, c.id, 'matched', p.id);
          done(c);
        },
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const logSelected = async (choice: BulkLogChoice) => {
    setSheet(null);
    const months = await logCapturesBulk(db, selected, choice);
    backupSoon(db, months);
    stopSelecting();
    emitDataChanged();
    load();
  };

  const ignoreSelected = () =>
    Alert.alert('Not expenses?', `Mark ${selected.length} payment${selected.length === 1 ? '' : 's'} as not an expense?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Mark', style: 'destructive', onPress: async () => { await ignoreCaptures(db, selected); stopSelecting(); emitDataChanged(); load(); } },
    ]);

  const ignoreAll = () =>
    Alert.alert('Ignore all?', `Skip all ${items.length} payments in the inbox?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Ignore all', style: 'destructive', onPress: async () => { await ignoreAllNewCaptures(db); emitDataChanged(); load(); } },
    ]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {!captureAvailable() && (
        <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
          <Text style={styles.text}>Automatic capture needs the installed app (it doesn't run in Expo Go). You can still add expenses by hand.</Text>
        </Card>
      )}

      {captureAvailable() && (
        <Pressable onPress={() => router.push('/scan')}>
          <Card style={[styles.row, { justifyContent: 'space-between' }]}>
            <Text style={styles.text}>🔍 Missing a payment? Check SMS</Text>
            <Text style={{ color: colors.primary }}>›</Text>
          </Card>
        </Pressable>
      )}

      {items.length > 1 && (
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Text style={styles.muted}>{items.length} payments waiting</Text>
          {selecting ? (
            <View style={[styles.row, { gap: 18 }]}>
              <Pressable onPress={() => setSelected(selected.length === items.length ? [] : items.map((c) => c.id))} hitSlop={8}>
                <Text style={{ color: colors.primary }}>{selected.length === items.length ? 'Select none' : 'Select all'}</Text>
              </Pressable>
              <Pressable onPress={stopSelecting} hitSlop={8}>
                <Text style={{ color: colors.danger, fontWeight: '600' }}>✕ Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable onPress={() => setSelecting(true)} hitSlop={8}>
              <Text style={{ color: colors.primary }}>Select several</Text>
            </Pressable>
          )}
        </View>
      )}

      {items.length === 0 ? (
        <Card><Empty text={'No new payments.\nBank SMS and payment-app alerts land here.'} /></Card>
      ) : items.map((c) => selecting ? (
        <Pressable key={c.id} onPress={() => toggle(c.id)}>
          <Card style={[styles.row, { gap: 10 }, selected.includes(c.id) && { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <Text style={{ fontSize: 18 }}>{selected.includes(c.id) ? '☑️' : '⬜'}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.text, { fontWeight: '600' }]} numberOfLines={1}>{c.merchant || 'Unknown merchant'}</Text>
              <Text style={styles.muted}>{shortDate(c.occurred_at)} · {sourceLabel(c)}</Text>
            </View>
            <Text style={styles.amount}>{formatPaise(c.amount_paise)}</Text>
          </Card>
        </Pressable>
      ) : (
        <Card key={c.id} style={{ gap: 10 }}>
          <View style={[styles.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.text, { fontWeight: '600' }]} numberOfLines={1}>{c.merchant || 'Unknown merchant'}</Text>
              <Text style={styles.muted}>{shortDate(c.occurred_at)} · {sourceLabel(c)}{c.account ? ` ··${c.account}` : ''}</Text>
            </View>
            <Text style={[styles.amount, { fontSize: 18 }]}>{formatPaise(c.amount_paise)}</Text>
          </View>
          <View style={[styles.row]}>
            <View style={{ flex: 1 }}><Button title="Split" onPress={() => router.push(`/expense/new?capture=${c.id}&split=1`)} /></View>
            <View style={{ flex: 1 }}><Button title="Just me" variant="secondary" onPress={() => justMe(c)} /></View>
          </View>
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <Pressable onPress={() => linkToPending(c)} hitSlop={8}><Text style={{ color: colors.primary }}>Already added it</Text></Pressable>
            <Pressable onPress={() => Alert.alert(c.sender, c.body)} hitSlop={8}><Text style={{ color: colors.muted }}>Message</Text></Pressable>
            <Pressable onPress={() => ignore(c)} hitSlop={8}><Text style={{ color: colors.danger }}>Not an expense</Text></Pressable>
          </View>
        </Card>
      ))}

      {selecting ? (
        <Card style={{ gap: 8 }}>
          <Text style={styles.text}>{selected.length} selected</Text>
          <View style={styles.row}>
            <View style={{ flex: 1 }}><Button title="Just me" disabled={!selected.length} onPress={() => setSheet('me')} /></View>
            <View style={{ flex: 1 }}><Button title="Split" disabled={!selected.length} onPress={() => setSheet('split')} /></View>
          </View>
          <View style={styles.row}>
            <View style={{ flex: 1 }}><Button title="Not expenses" variant="danger" disabled={!selected.length} onPress={ignoreSelected} /></View>
            <View style={{ flex: 1 }}><Button title="Cancel" variant="secondary" onPress={stopSelecting} /></View>
          </View>
        </Card>
      ) : items.length > 1 && <Button title="Ignore all" variant="secondary" onPress={ignoreAll} />}

      <BulkLogSheet visible={sheet !== null} mode={sheet ?? 'me'} count={selected.length}
        totalPaise={items.filter((c) => selected.includes(c.id)).reduce((a, c) => a + c.amount_paise, 0)}
        onDone={logSelected} onClose={() => setSheet(null)} />

      {skipped.length > 0 && (
        <>
          <Pressable onPress={() => setShowSkipped(!showSkipped)}>
            <SectionTitle>{showSkipped ? '▾' : '▸'} Skipped automatically ({skipped.length})</SectionTitle>
          </Pressable>
          {showSkipped && (
            <Card style={{ paddingVertical: 4 }}>
              {skipped.map((c, i) => (
                <Pressable key={c.id} onPress={() => Alert.alert(ignoreReasonLabel(c.reason as IgnoreReason), c.body, [
                  { text: 'Close', style: 'cancel' },
                  { text: 'Log it anyway', onPress: async () => { await setCaptureStatus(db, c.id, 'new'); emitDataChanged(); load(); } },
                ])}
                  style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderColor: colors.border }}>
                  <View style={[styles.row, { justifyContent: 'space-between' }]}>
                    <Text style={[styles.text, { flex: 1 }]} numberOfLines={1}>{c.merchant || sourceLabel(c)}</Text>
                    <Text style={styles.muted}>{formatPaise(c.amount_paise)}</Text>
                  </View>
                  <Text style={styles.muted}>{shortDate(c.occurred_at)} · {ignoreReasonLabel(c.reason as IgnoreReason)}</Text>
                </Pressable>
              ))}
            </Card>
          )}
        </>
      )}
    </ScrollView>
  );
}
