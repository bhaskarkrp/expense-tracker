import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { BackHandler, Pressable, ScrollView, Text, View } from 'react-native';
import { CategoryPicker } from '../../components/CategoryPicker';
import { Button, Card, colors, Empty, SectionTitle, StatusBadge, styles } from '../../components/ui';
import { CategoryTotal, ExpenseRow, categoryTotalsForMonth, listExpensesForMonth, setCategoryForExpenses } from '../../db/repo';
import { currentMonthKey, monthLabel, shiftMonth, shortDate } from '../../lib/dates';
import { formatPaise } from '../../lib/money';
import { backupSoon } from '../../services/backup';
import { emitDataChanged, useDataVersion } from '../../services/events';
import { expenseSubtitle, expenseTitle } from '../../lib/labels';

export default function MonthScreen() {
  const db = useSQLiteContext();
  const version = useDataVersion();
  const [month, setMonth] = useState(currentMonthKey());
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [totals, setTotals] = useState<CategoryTotal[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [picker, setPicker] = useState(false);

  const toggle = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const stopSelecting = () => { setSelecting(false); setSelected([]); };

  // Phone's Back button leaves selection mode first.
  useFocusEffect(useCallback(() => {
    if (!selecting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { stopSelecting(); return true; });
    return () => sub.remove();
  }, [selecting]));
  const applyCategory = async (categoryId: number | null) => {
    setPicker(false);
    const months = await setCategoryForExpenses(db, selected, categoryId);
    backupSoon(db, months);
    stopSelecting();
    emitDataChanged();
    load();
  };

  const load = useCallback(async () => {
    const [e, t] = await Promise.all([listExpensesForMonth(db, month), categoryTotalsForMonth(db, month)]);
    setExpenses(e);
    setTotals(t);
  }, [db, month]);

  // Leaving the month clears the selection.
  const changeMonth = (m: string) => { stopSelecting(); setMonth(m); };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load, version]));

  const myTotal = totals.reduce((a, t) => a + t.total, 0);
  const paidTotal = expenses.reduce((a, e) => a + e.total_paise, 0);
  const lentTotal = expenses.reduce((a, e) => a + (e.total_paise - e.my_share_paise), 0);
  const pending = expenses.filter((e) => e.status === 'pending').length;
  const maxCat = Math.max(1, ...totals.map((t) => t.total));
  const isCurrent = month === currentMonthKey();

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Pressable onPress={() => changeMonth(shiftMonth(month, -1))} hitSlop={12}><Text style={{ fontSize: 22 }}>‹</Text></Pressable>
          <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{monthLabel(month)}</Text>
          <Pressable onPress={() => !isCurrent && changeMonth(shiftMonth(month, 1))} hitSlop={12} disabled={isCurrent}>
            <Text style={{ fontSize: 22, opacity: isCurrent ? 0.2 : 1 }}>›</Text>
          </Pressable>
        </View>

        <Card>
          <Text style={styles.muted}>My spend</Text>
          <Text style={styles.big}>{formatPaise(myTotal, { showPaise: false })}</Text>
          <View style={[styles.row, { marginTop: 6, gap: 16 }]}>
            <Text style={styles.muted}>Paid {formatPaise(paidTotal, { showPaise: false })}</Text>
            <Text style={styles.muted}>Lent {formatPaise(lentTotal, { showPaise: false })}</Text>
            {pending > 0 && <Text style={[styles.muted, { color: colors.warn }]}>{pending} pending</Text>}
          </View>
        </Card>

        <SectionTitle>By category</SectionTitle>
        <Card style={{ gap: 10 }}>
          {totals.length === 0 ? <Empty text="No spending yet" /> : totals.map((t) => (
            <View key={String(t.category_id)} style={{ gap: 4 }}>
              <View style={[styles.row, { justifyContent: 'space-between' }]}>
                <Text style={styles.text}>{t.icon ?? '❔'} {t.name ?? 'Uncategorised'}</Text>
                <Text style={styles.amount}>{formatPaise(t.total, { showPaise: false })}</Text>
              </View>
              <View style={{ height: 6, backgroundColor: colors.primarySoft, borderRadius: 3 }}>
                <View style={{ height: 6, width: `${(t.total / maxCat) * 100}%`, backgroundColor: colors.primary, borderRadius: 3 }} />
              </View>
            </View>
          ))}
        </Card>

        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <SectionTitle>Expenses</SectionTitle>
          {selecting ? (
            <View style={[styles.row, { gap: 16 }]}>
              <Pressable onPress={() => setSelected(selected.length === expenses.length ? [] : expenses.map((e) => e.id))} hitSlop={8}>
                <Text style={{ color: colors.primary, fontSize: 13 }}>{selected.length === expenses.length ? 'Select none' : 'Select all'}</Text>
              </Pressable>
              <Pressable onPress={stopSelecting} hitSlop={8}>
                <Text style={{ color: colors.danger, fontSize: 13, fontWeight: '600' }}>✕ Cancel</Text>
              </Pressable>
            </View>
          ) : expenses.length > 1 ? (
            <Pressable onPress={() => setSelecting(true)} hitSlop={8}>
              <Text style={{ color: colors.primary, fontSize: 13 }}>Select</Text>
            </Pressable>
          ) : null}
        </View>
        {!selecting && (
          <Pressable onPress={() => router.push('/scan')} hitSlop={8}>
            <Text style={{ color: colors.primary, fontSize: 13 }}>Missing something? Check SMS</Text>
          </Pressable>
        )}
        {!selecting && expenses.length > 1 && <Text style={styles.muted}>Tip: long-press an expense to select several and set their category.</Text>}
        <Card style={{ paddingVertical: 4 }}>
          {expenses.length === 0 ? <Empty text="Tap + to add your first expense" /> : expenses.map((e, i) => (
            <Pressable key={e.id}
              onPress={() => (selecting ? toggle(e.id) : router.push(`/expense/${e.id}`))}
              onLongPress={() => { setSelecting(true); toggle(e.id); }}
              style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderColor: colors.border, gap: 4,
                backgroundColor: selected.includes(e.id) ? colors.primarySoft : 'transparent', marginHorizontal: -14, paddingHorizontal: 14 }}>
              <View style={[styles.row, { justifyContent: 'space-between' }]}>
                {selecting && <Text style={{ fontSize: 18 }}>{selected.includes(e.id) ? '☑️' : '⬜'}</Text>}
                <Text style={[styles.text, { flex: 1 }]} numberOfLines={1}>
                  {e.category_icon ?? '❔'} {expenseTitle(e)}
                </Text>
                <Text style={styles.amount}>{formatPaise(e.my_share_paise)}</Text>
              </View>
              <View style={[styles.row, { justifyContent: 'space-between' }]}>
                <Text style={[styles.muted, { flex: 1 }]} numberOfLines={1}>
                  {expenseSubtitle(e) ? `${expenseSubtitle(e)} · ` : ''}{shortDate(e.occurred_at)}
                </Text>
                <StatusBadge status={e.status} />
              </View>
              {e.split_count > 0 && (
                <Text style={styles.muted} numberOfLines={1}>
                  Your share of {formatPaise(e.total_paise)} · split {e.split_count + (e.my_share_paise > 0 ? 1 : 0)} ways
                </Text>
              )}
            </Pressable>
          ))}
        </Card>
        {selecting && <View style={{ height: 80 }} />}
      </ScrollView>

      {selecting ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 12, backgroundColor: colors.card,
          borderTopWidth: 1, borderColor: colors.border, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Text style={[styles.text, { width: 90 }]}>{selected.length} selected</Text>
          <View style={{ flex: 1 }}><Button title="Set category" disabled={!selected.length} onPress={() => setPicker(true)} /></View>
          <View style={{ width: 90 }}><Button title="Cancel" variant="secondary" onPress={stopSelecting} /></View>
        </View>
      ) : (
      <Pressable onPress={() => router.push('/expense/new')}
        style={({ pressed }) => ({
          position: 'absolute', right: 20, bottom: 24, width: 60, height: 60, borderRadius: 30,
          backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
          elevation: 4, opacity: pressed ? 0.85 : 1,
        })}>
        <Text style={{ color: '#fff', fontSize: 30, marginTop: -2 }}>+</Text>
      </Pressable>
      )}

      <CategoryPicker visible={picker} title={`Category for ${selected.length} expense${selected.length === 1 ? '' : 's'}`}
        onPick={applyCategory} onClose={() => setPicker(false)} />
    </View>
  );
}
