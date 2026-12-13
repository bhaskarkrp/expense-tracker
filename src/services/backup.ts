// Backups to a folder you choose on the phone (e.g. Documents/ExpenseTracker).
// One JSON + one CSV per month, plus meta.json with people, groups and categories.
// Files live outside the app, so they survive uninstalling; copy the folder to a
// laptop / pendrive now and then to survive losing the phone.

import { Directory, File } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getSetting, setSetting } from '../db/repo';
import { toLocalStamp } from '../lib/dates';

const DIR_KEY = 'backup_dir_uri';
const LAST_KEY = 'backup_last_at';
const ERR_KEY = 'backup_last_error';
const FORMAT = 1;
const MONTH_FILE = /^(\d{4}-\d{2})\.json$/;

export interface MonthBackup {
  app: 'expense-tracker';
  format: number;
  month: string;
  exportedAt: string;
  expenses: BackupExpense[];
}

export interface BackupExpense {
  id: number;
  occurred_at: string;
  month: string;
  total_paise: number;
  my_share_paise: number;
  category_id: number | null;
  category: string | null;
  category_icon: string | null;
  merchant: string;
  note: string;
  source: string;
  status: string;
  bank: string | null;
  ref: string | null;
  split_mode: string | null;
  created_at: string;
  updated_at: string;
  splits: { person_id: number; person: string; amount_paise: number; settled_at: string | null }[];
}

interface MetaBackup {
  app: 'expense-tracker';
  format: number;
  exportedAt: string;
  categories: { id: number; name: string; icon: string; sort: number }[];
  people: { id: number; name: string; created_at: string }[];
  groups: { id: number; name: string }[];
  group_members: { group_id: number; person_id: number }[];
  merchant_categories: { merchant_key: string; category_id: number }[];
}

export async function getBackupDir(db: SQLiteDatabase): Promise<Directory | null> {
  const uri = await getSetting(db, DIR_KEY);
  return uri ? new Directory(uri) : null;
}

export async function backupStatus(db: SQLiteDatabase) {
  const [uri, last, error] = await Promise.all([getSetting(db, DIR_KEY), getSetting(db, LAST_KEY), getSetting(db, ERR_KEY)]);
  return { folder: uri ? decodeURIComponent(uri.split('/').pop() ?? uri).replace(/^primary:/, '') : null, last, error: error || null };
}

/** Opens Android's folder picker. Returns false if cancelled. */
export async function chooseBackupDir(db: SQLiteDatabase): Promise<boolean> {
  try {
    const dir = await Directory.pickDirectoryAsync();
    if (!dir?.uri) return false;
    await setSetting(db, DIR_KEY, dir.uri);
    return true;
  } catch {
    return false;
  }
}

async function writeText(dir: Directory, name: string, mime: string, content: string) {
  // Replace instead of overwrite: some storage providers don't truncate on write.
  for (const entry of dir.list()) {
    if (entry instanceof File && entry.name === name) entry.delete();
  }
  const file = dir.createFile(name, mime);
  await file.write(content);
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const rupees = (p: number) => (p / 100).toFixed(2);

async function monthData(db: SQLiteDatabase, month: string): Promise<MonthBackup> {
  const expenses = await db.getAllAsync<Omit<BackupExpense, 'splits'>>(
    `SELECT e.id, e.occurred_at, e.month, e.total_paise, e.my_share_paise, e.category_id, c.name AS category,
       c.icon AS category_icon, e.merchant, e.note, e.source, e.status, e.bank, e.ref, e.split_mode, e.created_at, e.updated_at
     FROM expenses e LEFT JOIN categories c ON c.id = e.category_id WHERE e.month = ? ORDER BY e.occurred_at`, month);
  const splits = await db.getAllAsync<{ expense_id: number; person_id: number; person: string; amount_paise: number; settled_at: string | null }>(
    `SELECT s.expense_id, s.person_id, p.name AS person, s.amount_paise, s.settled_at
     FROM splits s JOIN expenses e ON e.id = s.expense_id JOIN people p ON p.id = s.person_id WHERE e.month = ?`, month);
  return {
    app: 'expense-tracker', format: FORMAT, month, exportedAt: toLocalStamp(new Date()),
    expenses: expenses.map((e) => ({
      ...e,
      splits: splits.filter((s) => s.expense_id === e.id).map(({ expense_id: _, ...s }) => s),
    })),
  };
}

function monthCsv(data: MonthBackup): string {
  const head = ['Date', 'Merchant', 'Note', 'Category', 'Total (₹)', 'My share (₹)', 'Status', 'Split with'];
  const lines = data.expenses.map((e) => [
    e.occurred_at.replace('T', ' '), e.merchant, e.note, e.category ?? '', rupees(e.total_paise), rupees(e.my_share_paise),
    e.status, e.splits.map((s) => `${s.person} ${rupees(s.amount_paise)}${s.settled_at ? ' (paid)' : ''}`).join('; '),
  ].map(csvCell).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}

async function metaData(db: SQLiteDatabase): Promise<MetaBackup> {
  const [categories, people, groups, group_members, merchant_categories] = await Promise.all([
    db.getAllAsync<MetaBackup['categories'][number]>('SELECT id, name, icon, sort FROM categories'),
    db.getAllAsync<MetaBackup['people'][number]>('SELECT id, name, created_at FROM people'),
    db.getAllAsync<MetaBackup['groups'][number]>('SELECT id, name FROM groups'),
    db.getAllAsync<MetaBackup['group_members'][number]>('SELECT group_id, person_id FROM group_members'),
    db.getAllAsync<MetaBackup['merchant_categories'][number]>('SELECT merchant_key, category_id FROM merchant_categories'),
  ]);
  return { app: 'expense-tracker', format: FORMAT, exportedAt: toLocalStamp(new Date()), categories, people, groups, group_members, merchant_categories };
}

/** Write meta.json and the given months (all months if omitted). No-op if no folder is chosen. */
export async function backup(db: SQLiteDatabase, months?: string[]): Promise<boolean> {
  const dir = await getBackupDir(db);
  if (!dir) return false;
  try {
    const list = months ?? (await db.getAllAsync<{ month: string }>('SELECT DISTINCT month FROM expenses')).map((r) => r.month);
    await writeText(dir, 'meta.json', 'application/json', JSON.stringify(await metaData(db), null, 1));
    for (const m of new Set(list)) {
      const data = await monthData(db, m);
      await writeText(dir, `${m}.json`, 'application/json', JSON.stringify(data, null, 1));
      await writeText(dir, `${m}.csv`, 'text/csv', monthCsv(data));
    }
    await setSetting(db, LAST_KEY, toLocalStamp(new Date()));
    await setSetting(db, ERR_KEY, '');
    return true;
  } catch (e) {
    await setSetting(db, ERR_KEY, String((e as Error)?.message ?? e));
    return false;
  }
}

/** Fire-and-forget backup after a change. Never throws. */
export function backupSoon(db: SQLiteDatabase, months?: string[]) {
  backup(db, months).catch(() => {});
}

export async function listBackupMonths(db: SQLiteDatabase): Promise<string[]> {
  const dir = await getBackupDir(db);
  if (!dir) return [];
  return dir.list()
    .filter((e): e is File => e instanceof File)
    .map((f) => f.name.match(MONTH_FILE)?.[1])
    .filter((m): m is string => !!m)
    .sort()
    .reverse();
}

async function readJson<T>(dir: Directory, name: string): Promise<T | null> {
  const f = dir.list().find((e): e is File => e instanceof File && e.name === name);
  if (!f) return null;
  return JSON.parse(await f.text()) as T;
}

export async function readBackupMonth(db: SQLiteDatabase, month: string): Promise<MonthBackup | null> {
  const dir = await getBackupDir(db);
  return dir ? readJson<MonthBackup>(dir, `${month}.json`) : null;
}

/**
 * Replace everything in the app with what's in the backup folder.
 * Captured SMS are not backed up (they can be re-read from the inbox).
 */
export async function restoreFromBackup(db: SQLiteDatabase): Promise<{ months: number; expenses: number }> {
  const dir = await getBackupDir(db);
  if (!dir) throw new Error('Choose the backup folder first');
  const meta = await readJson<MetaBackup>(dir, 'meta.json');
  if (!meta || meta.app !== 'expense-tracker') throw new Error('No meta.json from this app in that folder');
  const months = dir.list()
    .filter((e): e is File => e instanceof File && MONTH_FILE.test(e.name));
  const data: MonthBackup[] = [];
  for (const f of months) {
    const d = JSON.parse(await f.text()) as MonthBackup;
    if (d.app === 'expense-tracker') data.push(d);
  }

  let count = 0;
  await db.withTransactionAsync(async () => {
    await db.execAsync(`DELETE FROM splits; DELETE FROM captures; DELETE FROM expenses; DELETE FROM group_members;
      DELETE FROM groups; DELETE FROM people; DELETE FROM merchant_categories; DELETE FROM categories;`);
    for (const c of meta.categories) await db.runAsync('INSERT INTO categories (id, name, icon, sort) VALUES (?,?,?,?)', c.id, c.name, c.icon, c.sort);
    for (const p of meta.people) await db.runAsync('INSERT INTO people (id, name, created_at) VALUES (?,?,?)', p.id, p.name, p.created_at);
    for (const g of meta.groups) await db.runAsync('INSERT INTO groups (id, name) VALUES (?,?)', g.id, g.name);
    for (const m of meta.group_members) await db.runAsync('INSERT INTO group_members (group_id, person_id) VALUES (?,?)', m.group_id, m.person_id);
    for (const m of meta.merchant_categories) {
      await db.runAsync('INSERT INTO merchant_categories (merchant_key, category_id) VALUES (?,?)', m.merchant_key, m.category_id);
    }
    for (const month of data) {
      for (const e of month.expenses) {
        await db.runAsync(
          `INSERT INTO expenses (id, occurred_at, month, total_paise, my_share_paise, category_id, merchant, note, source,
             status, bank, ref, split_mode, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          e.id, e.occurred_at, e.month, e.total_paise, e.my_share_paise, e.category_id, e.merchant, e.note, e.source,
          e.status, e.bank, e.ref, e.split_mode, e.created_at, e.updated_at);
        for (const s of e.splits) {
          await db.runAsync('INSERT INTO splits (expense_id, person_id, amount_paise, settled_at) VALUES (?,?,?,?)',
            e.id, s.person_id, s.amount_paise, s.settled_at);
        }
        count++;
      }
    }
  });
  return { months: data.length, expenses: count };
}
