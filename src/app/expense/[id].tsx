import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Button, Card, Chip, colors, Input, SectionTitle, Segmented, StatusBadge, styles } from '../../components/ui';
import {
  Capture, Category, ExpenseStatus, Group, Person, deleteExpense, getCapture, getExpense, getSplits, listCategories,
  listGroups, listPeople, saveExpense, setCaptureStatus, suggestCategory,
} from '../../db/repo';
import { fromLocalStamp, monthKey, shortDate, toLocalStamp } from '../../lib/dates';
import { formatPaise, paiseToInput, parseRupeesToPaise } from '../../lib/money';
import { computeSplit, SplitMode } from '../../lib/split';
import { backupSoon } from '../../services/backup';
import { emitDataChanged } from '../../services/events';

export default function ExpenseScreen() {
  const db = useSQLiteContext();
  const { id, capture: captureParam, split: splitParam } = useLocalSearchParams<{ id: string; capture?: string; split?: string }>();
  const editingId = id && id !== 'new' ? Number(id) : undefined;
  const captureId = !editingId && captureParam ? Number(captureParam) : undefined;
  const [capture, setCapture] = useState<Capture | null>(null);
  const [originalMonth, setOriginalMonth] = useState<string | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);

  const [amountText, setAmountText] = useState('');
  const [merchant, setMerchant] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(new Date());
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [status, setStatus] = useState<ExpenseStatus>('pending');

  const [splitOn, setSplitOn] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [includeMe, setIncludeMe] = useState(true);
  const [mode, setMode] = useState<SplitMode>('equal');
  const [exactText, setExactText] = useState<Record<number, string>>({});
  const [pctText, setPctText] = useState<Record<number, string>>({});
  const [mePctText, setMePctText] = useState('');

  useEffect(() => {
    (async () => {
      const [c, p, g] = await Promise.all([listCategories(db), listPeople(db), listGroups(db)]);
      setCategories(c); setPeople(p); setGroups(g);
      if (captureId) {
        const cap = await getCapture(db, captureId);
        if (cap) {
          setCapture(cap);
          setAmountText(paiseToInput(cap.amount_paise));
          setMerchant(cap.merchant);
          setDate(fromLocalStamp(cap.occurred_at));
          setStatus('confirmed');
          setSplitOn(splitParam !== '0');
          const suggested = await suggestCategory(db, cap.merchant);
          if (suggested) setCategoryId(suggested);
        }
      }
      if (!editingId) return;
      const e = await getExpense(db, editingId);
      if (!e) return;
      const splits = await getSplits(db, editingId);
      setAmountText(paiseToInput(e.total_paise));
      setMerchant(e.merchant); setNote(e.note);
      setDate(fromLocalStamp(e.occurred_at));
      setOriginalMonth(e.month);
      setCategoryId(e.category_id); setCategoryTouched(true);
      setStatus(e.status);
      if (splits.length) {
        setSplitOn(true);
        setSelected(splits.map((s) => s.person_id));
        setIncludeMe(e.my_share_paise > 0);
        const m = e.split_mode ?? 'exact';
        setMode(m);
        setExactText(Object.fromEntries(splits.map((s) => [s.person_id, paiseToInput(s.amount_paise)])));
        const pct = (v: number) => String(Math.round((v / e.total_paise) * 10000) / 100);
        setPctText(Object.fromEntries(splits.map((s) => [s.person_id, pct(s.amount_paise)])));
        setMePctText(pct(e.my_share_paise));
      }
    })();
  }, [db, editingId, captureId, splitParam]);

  const totalPaise = parseRupeesToPaise(amountText) ?? 0;

  const split = useMemo(() => {
    if (!splitOn || selected.length === 0) return { myShare: totalPaise, others: [] as { personId: number; amount: number }[], error: totalPaise ? undefined : 'Enter an amount' };
    return computeSplit({
      totalPaise, mode, includeMe, personIds: selected,
      exact: Object.fromEntries(selected.map((pid) => [pid, parseRupeesToPaise(exactText[pid] ?? '') ?? 0])),
      percent: Object.fromEntries(selected.map((pid) => [pid, Number(pctText[pid]) || 0])),
      mePercent: Number(mePctText) || 0,
    });
  }, [splitOn, selected, totalPaise, mode, includeMe, exactText, pctText, mePctText]);

  const togglePerson = (pid: number) =>
    setSelected((s) => (s.includes(pid) ? s.filter((x) => x !== pid) : [...s, pid]));

  const toggleGroup = (g: Group) => {
    const allIn = g.memberIds.every((m) => selected.includes(m));
    setSelected((s) => (allIn ? s.filter((x) => !g.memberIds.includes(x)) : Array.from(new Set([...s, ...g.memberIds]))));
  };

  const onMerchantBlur = async () => {
    if (categoryTouched) return;
    const suggested = await suggestCategory(db, merchant);
    if (suggested) setCategoryId(suggested);
  };

  const pickDate = () => {
    DateTimePickerAndroid.open({
      value: date, mode: 'date', maximumDate: new Date(),
      onChange: (ev, d) => {
        if (ev.type !== 'set' || !d) return;
        DateTimePickerAndroid.open({
          value: d, mode: 'time', is24Hour: true,
          onChange: (ev2, t) => setDate(ev2.type === 'set' && t ? t : d),
        });
      },
    });
  };

  const save = async () => {
    if (split.error) return Alert.alert('Check the split', split.error);
    const occurredAt = toLocalStamp(date);
    const savedId = await saveExpense(db, {
      occurredAt,
      totalPaise,
      mySharePaise: split.myShare,
      categoryId,
      merchant, note,
      splitMode: splitOn && selected.length ? mode : null,
      splits: split.others.filter((o) => o.amount > 0),
      ...(capture ? { status: 'confirmed' as const, source: capture.source.split(':')[0], ref: capture.ref, bank: capture.bank } : {}),
    }, editingId);
    if (capture) await setCaptureStatus(db, capture.id, 'logged', savedId);
    backupSoon(db, [monthKey(occurredAt), ...(originalMonth ? [originalMonth] : [])]);
    emitDataChanged();
    router.back();
  };

  const remove = () => {
    if (!editingId) return;
    Alert.alert('Delete expense?', 'This also removes what others owe you for it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        await deleteExpense(db, editingId);
        if (originalMonth) backupSoon(db, [originalMonth]);
        emitDataChanged();
        router.back();
      } },
    ]);
  };

  const othersTotal = split.others.reduce((a, o) => a + o.amount, 0);

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: editingId ? 'Edit expense' : capture ? 'Log payment' : 'New expense' }} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card style={{ gap: 10 }}>
          <Input value={amountText} onChangeText={setAmountText} placeholder="₹ Amount" keyboardType="decimal-pad"
            autoFocus={!editingId} style={{ fontSize: 28, fontWeight: '700' }} />
          <Input value={merchant} onChangeText={setMerchant} onBlur={onMerchantBlur} placeholder="Title (Swiggy, Uber, rent…)" />
          <Input value={note} onChangeText={setNote} placeholder="Note (optional)" />
          <Pressable onPress={pickDate} style={[styles.row, { justifyContent: 'space-between' }]}>
            <Text style={styles.muted}>When</Text>
            <Text style={[styles.text, { color: colors.primary }]}>{shortDate(toLocalStamp(date))}</Text>
          </Pressable>
          {editingId && <StatusBadge status={status} />}
        </Card>

        <SectionTitle>Category</SectionTitle>
        <View style={styles.wrap}>
          {categories.map((c) => (
            <Chip key={c.id} label={`${c.icon} ${c.name}`} selected={categoryId === c.id}
              onPress={() => { setCategoryId(categoryId === c.id ? null : c.id); setCategoryTouched(true); }} />
          ))}
        </View>

        <Card style={[styles.row, { justifyContent: 'space-between' }]}>
          <Text style={[styles.text, { fontWeight: '600' }]}>Split this expense</Text>
          <Switch value={splitOn} onValueChange={setSplitOn} />
        </Card>

        {splitOn && (
          <Card style={{ gap: 12 }}>
            {people.length === 0 ? (
              <Text style={styles.muted}>Add people in the Setup tab first.</Text>
            ) : (
              <>
                {groups.length > 0 && (
                  <View style={styles.wrap}>
                    {groups.map((g) => (
                      <Chip key={g.id} label={`👥 ${g.name}`}
                        selected={g.memberIds.length > 0 && g.memberIds.every((m) => selected.includes(m))}
                        onPress={() => toggleGroup(g)} />
                    ))}
                  </View>
                )}
                <View style={styles.wrap}>
                  {people.map((p) => (
                    <Chip key={p.id} label={p.name} selected={selected.includes(p.id)} onPress={() => togglePerson(p.id)} />
                  ))}
                </View>
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <Text style={styles.text}>Include me</Text>
                  <Switch value={includeMe} onValueChange={setIncludeMe} />
                </View>
                <Segmented value={mode} onChange={setMode} options={[
                  { value: 'equal', label: 'Equal' }, { value: 'exact', label: '₹ Exact' }, { value: 'percent', label: '% Percent' },
                ]} />

                {mode !== 'equal' && selected.length > 0 && (
                  <View style={{ gap: 8 }}>
                    {mode === 'percent' && includeMe && (
                      <ShareRow label="Me" value={mePctText} onChange={setMePctText} suffix="%" />
                    )}
                    {selected.map((pid) => {
                      const name = people.find((p) => p.id === pid)?.name ?? '?';
                      return mode === 'exact' ? (
                        <ShareRow key={pid} label={name} value={exactText[pid] ?? ''} prefix="₹"
                          onChange={(v) => setExactText((s) => ({ ...s, [pid]: v }))} />
                      ) : (
                        <ShareRow key={pid} label={name} value={pctText[pid] ?? ''} suffix="%"
                          onChange={(v) => setPctText((s) => ({ ...s, [pid]: v }))} />
                      );
                    })}
                    {mode === 'exact' && includeMe && <Text style={styles.muted}>Your share is whatever is left.</Text>}
                  </View>
                )}

                {mode !== 'exact' && selected.length > 0 && split.others.length > 0 && !split.error && (
                  <View style={{ gap: 4 }}>
                    {split.others.map((o) => (
                      <View key={o.personId} style={[styles.row, { justifyContent: 'space-between' }]}>
                        <Text style={styles.muted}>{people.find((p) => p.id === o.personId)?.name}</Text>
                        <Text style={styles.muted}>{formatPaise(o.amount)}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}
          </Card>
        )}

        <Card style={{ backgroundColor: colors.primarySoft, borderColor: colors.primarySoft }}>
          {split.error && totalPaise > 0 ? (
            <Text style={[styles.text, { color: colors.danger }]}>{split.error}</Text>
          ) : (
            <>
              <Text style={styles.muted}>Your share</Text>
              <Text style={styles.big}>{formatPaise(split.myShare)}</Text>
              {othersTotal > 0 && <Text style={styles.muted}>Others owe you {formatPaise(othersTotal)}</Text>}
            </>
          )}
        </Card>

        <Button title={editingId ? 'Save changes' : 'Save expense'} onPress={save} disabled={!!split.error} />
        {editingId && <Button title="Delete" variant="danger" onPress={remove} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ShareRow({ label, value, onChange, prefix, suffix }: {
  label: string; value: string; onChange: (v: string) => void; prefix?: string; suffix?: string;
}) {
  return (
    <View style={[styles.row, { justifyContent: 'space-between' }]}>
      <Text style={[styles.text, { flex: 1 }]}>{label}</Text>
      {prefix && <Text style={styles.muted}>{prefix}</Text>}
      <Input value={value} onChangeText={onChange} keyboardType="decimal-pad" placeholder="0"
        style={{ width: 110, textAlign: 'right', paddingVertical: 6 }} />
      {suffix && <Text style={styles.muted}>{suffix}</Text>}
    </View>
  );
}
