import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { type Category, listCategories } from '../db/repo';
import { Chip, colors, styles } from './ui';

/** Bottom sheet listing categories. onPick(null) = "Uncategorised". */
export function CategoryPicker({ visible, title, onPick, onClose }: {
  visible: boolean; title: string; onPick: (categoryId: number | null) => void; onClose: () => void;
}) {
  const db = useSQLiteContext();
  const [cats, setCats] = useState<Category[]>([]);
  useEffect(() => { if (visible) listCategories(db).then(setCats); }, [db, visible]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' }} onPress={onClose} />
      <View style={{ backgroundColor: colors.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, maxHeight: '70%', gap: 12 }}>
        <Text style={[styles.text, { fontWeight: '600', fontSize: 17 }]}>{title}</Text>
        <ScrollView contentContainerStyle={[styles.wrap, { paddingBottom: 24 }]}>
          {cats.map((c) => <Chip key={c.id} label={`${c.icon} ${c.name}`} onPress={() => onPick(c.id)} />)}
          <Chip label="❔ Uncategorised" onPress={() => onPick(null)} />
        </ScrollView>
      </View>
    </Modal>
  );
}
