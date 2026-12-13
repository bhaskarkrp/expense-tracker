import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { ExpenseCapture } from '../../../modules/expense-capture';
import { Button, Card, Chip, colors, Input, SectionTitle, styles } from '../../components/ui';
import {
  addCategory, addGroup, addPerson, Category, deleteCategory, deleteGroup, deletePerson,
  Group, listCategories, listGroups, listPeople, Person,
} from '../../db/repo';
import { shortDate } from '../../lib/dates';
import { backup, backupSoon, backupStatus, chooseBackupDir, restoreFromBackup } from '../../services/backup';
import { emitDataChanged, useDataVersion } from '../../services/events';
import { captureAvailable, hasSmsPermission, requestCapturePermissions, syncCaptures } from '../../services/ingest';
import { importStatement, pickStatementText } from '../../services/statementImport';

const TEST_SMS: [string, string][] = [
  ['VM-SBIUPI', 'Dear UPI user A/C X1234 debited by 250.0 on date {D} trf to SWIGGY Refno {R}. If not u? call 1800111109. -SBI'],
  ['AX-HDFCBK', 'Sent Rs.840.00\nFrom HDFC Bank A/C *1234\nTo ZOMATO LTD\nOn {D2}\nRef {R}\nNot You?\nCall 18002586161'],
  ['JM-ICICIT', 'INR 1,299.00 spent using ICICI Bank Card XX4321 on {D3} on AMAZON PAY. Avl Limit: INR 85,000.00.'],
  ['VM-SLCEIT', 'Hey! Rs. 450 paid to Uber via slice UPI. UPI Ref: {R}.'],
];

function fillTemplate(t: string) {
  const d = new Date();
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  const yy = String(d.getFullYear()).slice(2);
  const dd = String(d.getDate()).padStart(2, '0');
  return t.replace('{D}', `${dd}${mon}${yy}`)
    .replace('{D2}', `${dd}/${String(d.getMonth() + 1).padStart(2, '0')}/${yy}`)
    .replace('{D3}', `${dd}-${mon}-${yy}`)
    .replace('{R}', String(Math.floor(1e11 + Math.random() * 9e11)));
}

export default function SetupScreen() {
  const db = useSQLiteContext();
  const version = useDataVersion();
  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  const [personName, setPersonName] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupMembers, setGroupMembers] = useState<number[]>([]);
  const [catName, setCatName] = useState('');
  const [catIcon, setCatIcon] = useState('');

  const [sms, setSms] = useState(false);
  const [notifAccess, setNotifAccess] = useState(false);
  const [battery, setBattery] = useState(false);
  const [internet, setInternet] = useState<boolean | null>(null);
  const [bk, setBk] = useState<{ folder: string | null; last: string | null; error: string | null }>({ folder: null, last: null, error: null });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, g, c, b] = await Promise.all([listPeople(db), listGroups(db), listCategories(db), backupStatus(db)]);
    setPeople(p); setGroups(g); setCategories(c); setBk(b);
    if (captureAvailable()) {
      setSms(await hasSmsPermission());
      setNotifAccess(ExpenseCapture!.isNotificationAccessGranted());
      setBattery(ExpenseCapture!.isIgnoringBatteryOptimizations());
      setInternet(ExpenseCapture!.hasInternetPermission());
    }
  }, [db]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { load(); }, [load, version]));

  const changed = () => { backupSoon(db, []); load(); };

  const confirmDelete = (what: string, warning: string, run: () => Promise<unknown>) =>
    Alert.alert(`Delete ${what}?`, warning, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { await run(); backupSoon(db); emitDataChanged(); load(); } },
    ]);

  const enableSms = async () => {
    const res = await requestCapturePermissions();
    const denied = Object.entries(res).filter(([, v]) => v !== 'granted').map(([k]) => k.split('.').pop());
    if (denied.length) {
      Alert.alert('Permission needed',
        `Not allowed: ${denied.join(', ')}.\n\nIf Android says "Restricted setting": open App info → ⋮ (top right) → "Allow restricted settings", then try again.`,
        [{ text: 'Later', style: 'cancel' }, { text: 'Open App info', onPress: () => ExpenseCapture?.openAppSettings() }]);
    } else {
      const added = await syncCaptures(db);
      emitDataChanged();
      if (added) Alert.alert('Done', `Found ${added} recent payment${added === 1 ? '' : 's'} in your SMS. Check the Inbox tab.`);
    }
    load();
  };

  const doBackupNow = async () => {
    setBusy(true);
    const ok = await backup(db);
    setBusy(false);
    load();
    Alert.alert(ok ? 'Backup saved' : 'Backup failed', ok ? 'All months were written to your backup folder.' : 'Choose the folder again and retry.');
  };

  const pickFolder = async () => {
    if (await chooseBackupDir(db)) {
      setBusy(true);
      await backup(db);
      setBusy(false);
    }
    load();
  };

  const restore = () =>
    Alert.alert('Restore from backup?', 'This REPLACES everything in the app with the files in your backup folder.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Restore', style: 'destructive', onPress: async () => {
        try {
          setBusy(true);
          const r = await restoreFromBackup(db);
          emitDataChanged();
          Alert.alert('Restored', `${r.expenses} expenses from ${r.months} months.`);
        } catch (e) {
          Alert.alert('Restore failed', String((e as Error).message));
        } finally { setBusy(false); load(); }
      } },
    ]);

  const importCsv = async () => {
    try {
      const file = await pickStatementText();
      if (!file) return;
      setBusy(true);
      const s = await importStatement(db, file.text);
      backupSoon(db, s.months);
      emitDataChanged();
      Alert.alert('Statement imported', [
        `${s.rows} debits read from ${file.name}`,
        `✅ ${s.confirmed} pending entries confirmed`,
        `• ${s.alreadyHad} already in the app`,
        `⚠️ ${s.added} you hadn't logged (marked "Review" on the Monthly tab)`,
        s.billPaymentsSkipped ? `• ${s.billPaymentsSkipped} card bill payments skipped` : '',
        s.creditsSkipped ? `• ${s.creditsSkipped} credits skipped` : '',
        s.unreadable ? `• ${s.unreadable} rows couldn't be read` : '',
      ].filter(Boolean).join('\n'));
    } catch (e) {
      Alert.alert("Couldn't import", String((e as Error).message));
    } finally { setBusy(false); }
  };

  const simulate = () =>
    Alert.alert('Send a test SMS?', 'Adds a fake bank SMS exactly like a real one would arrive (notification + Inbox).',
      [...TEST_SMS.map(([sender, body]) => ({
        text: sender.split('-')[1],
        onPress: () => { ExpenseCapture?.simulateSms(sender, fillTemplate(body)); },
      })), { text: 'Cancel', style: 'cancel' as const }]);

  const Status = ({ ok, label }: { ok: boolean; label: string }) => (
    <Text style={[styles.text, { color: ok ? colors.success : colors.warn }]}>{ok ? '✅' : '⚠️'} {label}</Text>
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <SectionTitle>Automatic capture</SectionTitle>
      {captureAvailable() ? (
        <Card style={{ gap: 10 }}>
          <Status ok={sms} label={sms ? 'Reading bank SMS' : 'SMS access is off'} />
          {!sms && <Button title="Allow SMS + notifications" onPress={enableSms} />}
          <Status ok={notifAccess} label={notifAccess ? 'Reading payment-app alerts (GPay, PhonePe…)' : 'Payment-app alerts: off (optional)'} />
          {!notifAccess && <Button title="Turn on notification access" variant="secondary" onPress={() => ExpenseCapture!.openNotificationAccessSettings()} />}
          <Status ok={battery} label={battery ? 'Battery optimisation: off for this app' : 'Battery saver may stop capture'} />
          {!battery && <Button title="Allow running in background" variant="secondary" onPress={() => ExpenseCapture!.requestIgnoreBatteryOptimizations()} />}
          <Text style={styles.muted}>
            iQOO / Vivo: also open App info → Battery → "Allow background activity" (or "High background power consumption"),
            and in iManager → App manager → Auto-start, turn it on for Expense Tracker. Lock the app in Recents (pull down on its card).
          </Text>
          <Button title="Open App info" variant="secondary" onPress={() => ExpenseCapture!.openAppSettings()} />
          {sms && <Button title="Check SMS for missed payments" variant="secondary" onPress={() => router.push('/scan')} />}
          <Pressable onPress={simulate}><Text style={{ color: colors.primary, textAlign: 'center', paddingTop: 4 }}>Send a test bank SMS</Text></Pressable>
        </Card>
      ) : (
        <Card><Text style={styles.muted}>Available in the installed Android app (not in Expo Go).</Text></Card>
      )}

      <SectionTitle>Backup folder</SectionTitle>
      <Card style={{ gap: 10 }}>
        {bk.folder ? (
          <>
            <Text style={styles.text}>📁 {bk.folder}</Text>
            <Text style={styles.muted}>{bk.last ? `Last saved ${shortDate(bk.last)}` : 'Not saved yet'}. Saves automatically after every change.</Text>
            {bk.error ? <Text style={[styles.muted, { color: colors.danger }]}>Last backup failed: {bk.error}</Text> : null}
            <View style={styles.row}>
              <View style={{ flex: 1 }}><Button title="Back up now" onPress={doBackupNow} disabled={busy} /></View>
              <View style={{ flex: 1 }}><Button title="Past months" variant="secondary" onPress={() => router.push('/archive')} /></View>
            </View>
            <View style={styles.row}>
              <View style={{ flex: 1 }}><Button title="Change folder" variant="secondary" onPress={pickFolder} disabled={busy} /></View>
              <View style={{ flex: 1 }}><Button title="Restore" variant="danger" onPress={restore} disabled={busy} /></View>
            </View>
            <Text style={styles.muted}>Copy this folder to a laptop or pendrive once a month; if the phone is lost, so is a folder on it.</Text>
          </>
        ) : (
          <>
            <Text style={styles.muted}>Pick a folder (e.g. Documents → new folder "ExpenseTracker"). One file per month is saved there and stays even if you uninstall the app.</Text>
            <Button title="Choose backup folder" onPress={pickFolder} disabled={busy} />
            <Text style={styles.muted}>Reinstalled the app? Choose your old folder, then tap Restore.</Text>
          </>
        )}
      </Card>

      <SectionTitle>Bank statement</SectionTitle>
      <Card style={{ gap: 10 }}>
        <Text style={styles.muted}>Import a CSV statement to confirm entries and find payments you missed.</Text>
        <Button title="Import CSV statement" variant="secondary" onPress={importCsv} disabled={busy} />
      </Card>

      <SectionTitle>People</SectionTitle>
      <Card style={{ gap: 10 }}>
        <View style={styles.wrap}>
          {people.length === 0 && <Text style={styles.muted}>No one yet. Add the people you split with.</Text>}
          {people.map((p) => (
            <Chip key={p.id} label={p.name}
              onLongPress={() => confirmDelete(p.name, 'Anything they still owe you will be removed too.', () => deletePerson(db, p.id))} />
          ))}
        </View>
        <View style={styles.row}>
          <Input value={personName} onChangeText={setPersonName} placeholder="Name" style={{ flex: 1 }} />
          <View style={{ width: 80 }}>
            <Button title="Add" disabled={!personName.trim()}
              onPress={async () => { await addPerson(db, personName); setPersonName(''); changed(); }} />
          </View>
        </View>
        {people.length > 0 && <Text style={styles.muted}>Long-press to delete.</Text>}
      </Card>

      <SectionTitle>Groups</SectionTitle>
      <Card style={{ gap: 10 }}>
        {groups.map((g) => (
          <Chip key={g.id} label={`👥 ${g.name} · ${g.memberIds.map((m) => people.find((p) => p.id === m)?.name).filter(Boolean).join(', ')}`}
            onLongPress={() => confirmDelete(g.name, 'People in it are kept.', () => deleteGroup(db, g.id))} />
        ))}
        <Input value={groupName} onChangeText={setGroupName} placeholder="New group (Flatmates, Goa trip…)" />
        {groupName.trim().length > 0 && (
          <>
            <Text style={styles.muted}>Who's in it?</Text>
            <View style={styles.wrap}>
              {people.map((p) => (
                <Chip key={p.id} label={p.name} selected={groupMembers.includes(p.id)}
                  onPress={() => setGroupMembers((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]))} />
              ))}
            </View>
            <Button title="Create group" disabled={groupMembers.length === 0}
              onPress={async () => { await addGroup(db, groupName, groupMembers); setGroupName(''); setGroupMembers([]); changed(); }} />
          </>
        )}
      </Card>

      <SectionTitle>Categories</SectionTitle>
      <Card style={{ gap: 10 }}>
        <View style={styles.wrap}>
          {categories.map((c) => (
            <Chip key={c.id} label={`${c.icon} ${c.name}`}
              onLongPress={() => confirmDelete(c.name, 'Expenses in it become uncategorised.', () => deleteCategory(db, c.id))} />
          ))}
        </View>
        <View style={styles.row}>
          <Input value={catIcon} onChangeText={setCatIcon} placeholder="🙂" style={{ width: 56, textAlign: 'center' }} maxLength={4} />
          <Input value={catName} onChangeText={setCatName} placeholder="New category" style={{ flex: 1 }} />
          <View style={{ width: 80 }}>
            <Button title="Add" disabled={!catName.trim()}
              onPress={async () => {
                try { await addCategory(db, catName, catIcon); setCatName(''); setCatIcon(''); changed(); }
                catch { Alert.alert('That category already exists'); }
              }} />
          </View>
        </View>
      </Card>

      <SectionTitle>Privacy</SectionTitle>
      <Card style={{ gap: 6 }}>
        <Text style={styles.text}>🔒 All data stays on this phone.</Text>
        {internet === false && <Text style={[styles.muted, { color: colors.success }]}>This build has no internet permission: Android blocks all network access for it.</Text>}
        {internet === true && <Text style={styles.muted}>Test build: internet is allowed only so it can talk to the developer tools. The private build removes it.</Text>}
      </Card>
    </ScrollView>
  );
}
