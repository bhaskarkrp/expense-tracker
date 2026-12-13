import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { type Category, type Group, listCategories, listGroups, listPeople, type Person } from '../db/repo';
import { formatPaise } from '../lib/money';
import { Button, Chip, colors, SectionTitle, styles } from './ui';

export interface BulkLogChoice {
  categoryId: number | null;
  personIds: number[];
  includeMe: boolean;
}

/**
 * One sheet for logging several Inbox payments at once.
 * mode "me": pick a category. mode "split": pick a category and who to split with (equal split).
 */
export function BulkLogSheet({ visible, mode, count, totalPaise, onDone, onClose }: {
  visible: boolean;
  mode: 'me' | 'split';
  count: number;
  totalPaise: number;
  onDone: (choice: BulkLogChoice) => void;
  onClose: () => void;
}) {
  const db = useSQLiteContext();
  const [cats, setCats] = useState<Category[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [includeMe, setIncludeMe] = useState(true);

  useEffect(() => {
    if (!visible) return;
    setCategoryId(null); setSelected([]); setIncludeMe(true);
    Promise.all([listCategories(db), listPeople(db), listGroups(db)]).then(([c, p, g]) => {
      setCats(c); setPeople(p); setGroups(g);
    });
  }, [db, visible]);

  const togglePerson = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleGroup = (g: Group) => {
    const allIn = g.memberIds.every((m) => selected.includes(m));
    setSelected((s) => (allIn ? s.filter((x) => !g.memberIds.includes(x)) : Array.from(new Set([...s, ...g.memberIds]))));
  };

  const ways = selected.length + (includeMe ? 1 : 0);
  const myShare = mode === 'me' || !selected.length ? totalPaise : includeMe ? Math.round(totalPaise / ways) : 0;
  const canSave = categoryId !== null && (mode === 'me' || selected.length > 0);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={onClose} />
      <View style={{ backgroundColor: colors.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, maxHeight: '85%', gap: 10 }}>
        <Text style={[styles.text, { fontWeight: '600', fontSize: 17 }]}>
          {mode === 'me' ? 'Just me' : 'Split equally'} · {count} payment{count === 1 ? '' : 's'} · {formatPaise(totalPaise)}
        </Text>
        <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
          <SectionTitle>Category</SectionTitle>
          <View style={styles.wrap}>
            {cats.map((c) => (
              <Chip key={c.id} label={`${c.icon} ${c.name}`} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} />
            ))}
          </View>

          {mode === 'split' && (
            <>
              <SectionTitle>Split with</SectionTitle>
              {people.length === 0 ? <Text style={styles.muted}>Add people in Setup first.</Text> : (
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
                    {people.map((p) => <Chip key={p.id} label={p.name} selected={selected.includes(p.id)} onPress={() => togglePerson(p.id)} />)}
                  </View>
                  <View style={[styles.row, { justifyContent: 'space-between' }]}>
                    <Text style={styles.text}>Include me</Text>
                    <Switch value={includeMe} onValueChange={setIncludeMe} />
                  </View>
                </>
              )}
            </>
          )}
        </ScrollView>

        <View style={{ backgroundColor: colors.primarySoft, borderRadius: 12, padding: 12 }}>
          <Text style={styles.muted}>Your share in total</Text>
          <Text style={[styles.amount, { fontSize: 20 }]}>{formatPaise(myShare)}</Text>
          {mode === 'split' && selected.length > 0 && (
            <Text style={styles.muted}>Each payment split {ways} ways · others owe you {formatPaise(totalPaise - myShare)}</Text>
          )}
        </View>
        <Button title={canSave ? `Log ${count} payment${count === 1 ? '' : 's'}` : mode === 'split' ? 'Pick a category and people' : 'Pick a category'}
          disabled={!canSave} onPress={() => onDone({ categoryId, personIds: mode === 'split' ? selected : [], includeMe })} />
        <Button title="Cancel" variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}
