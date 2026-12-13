import type { SQLiteDatabase } from 'expo-sqlite';
import { monthKey, toLocalStamp } from '../lib/dates';
import { computeSplit, type SplitMode } from '../lib/split';

export type ExpenseStatus = 'pending' | 'confirmed' | 'statement_only';

export interface Category { id: number; name: string; icon: string }
export interface Person { id: number; name: string }
export interface Group { id: number; name: string; memberIds: number[] }

export interface Expense {
  id: number;
  occurred_at: string;
  month: string;
  total_paise: number;
  my_share_paise: number;
  category_id: number | null;
  merchant: string;
  note: string;
  source: string;
  status: ExpenseStatus;
  split_mode: SplitMode | null;
}

export interface ExpenseRow extends Expense {
  category_name: string | null;
  category_icon: string | null;
  split_count: number;
}

export interface Split { person_id: number; amount_paise: number; settled_at: string | null }

export interface ExpenseInput {
  occurredAt: string;
  totalPaise: number;
  mySharePaise: number;
  categoryId: number | null;
  merchant: string;
  note: string;
  splitMode: SplitMode | null;
  splits: { personId: number; amount: number }[];
  status?: ExpenseStatus;
  source?: string;
  ref?: string | null;
  bank?: string | null;
}

const now = () => toLocalStamp(new Date());

export const merchantKey = (m: string) => m.trim().toLowerCase().replace(/\s+/g, ' ');

// ---------- categories ----------
export const listCategories = (db: SQLiteDatabase) =>
  db.getAllAsync<Category>('SELECT id, name, icon FROM categories ORDER BY sort, name');

export async function addCategory(db: SQLiteDatabase, name: string, icon: string) {
  const max = await db.getFirstAsync<{ m: number | null }>('SELECT MAX(sort) AS m FROM categories');
  await db.runAsync('INSERT INTO categories (name, icon, sort) VALUES (?, ?, ?)', name.trim(), icon || '📦', (max?.m ?? 0) + 1);
}

export const deleteCategory = (db: SQLiteDatabase, id: number) =>
  db.runAsync('DELETE FROM categories WHERE id = ?', id);

export async function suggestCategory(db: SQLiteDatabase, merchant: string): Promise<number | null> {
  const key = merchantKey(merchant);
  if (!key) return null;
  const row = await db.getFirstAsync<{ category_id: number }>(
    'SELECT category_id FROM merchant_categories WHERE merchant_key = ?', key);
  return row?.category_id ?? null;
}

// ---------- people & groups ----------
export const listPeople = (db: SQLiteDatabase) =>
  db.getAllAsync<Person>('SELECT id, name FROM people ORDER BY name COLLATE NOCASE');

export const addPerson = (db: SQLiteDatabase, name: string) =>
  db.runAsync('INSERT INTO people (name, created_at) VALUES (?, ?)', name.trim(), now());

export const deletePerson = (db: SQLiteDatabase, id: number) =>
  db.runAsync('DELETE FROM people WHERE id = ?', id);

export async function listGroups(db: SQLiteDatabase): Promise<Group[]> {
  const groups = await db.getAllAsync<{ id: number; name: string }>('SELECT id, name FROM groups ORDER BY name COLLATE NOCASE');
  const members = await db.getAllAsync<{ group_id: number; person_id: number }>('SELECT group_id, person_id FROM group_members');
  return groups.map((g) => ({
    ...g,
    memberIds: members.filter((m) => m.group_id === g.id).map((m) => m.person_id),
  }));
}

export async function addGroup(db: SQLiteDatabase, name: string, memberIds: number[]) {
  await db.withTransactionAsync(async () => {
    const r = await db.runAsync('INSERT INTO groups (name) VALUES (?)', name.trim());
    for (const pid of memberIds) {
      await db.runAsync('INSERT INTO group_members (group_id, person_id) VALUES (?, ?)', r.lastInsertRowId, pid);
    }
  });
}

export const deleteGroup = (db: SQLiteDatabase, id: number) =>
  db.runAsync('DELETE FROM groups WHERE id = ?', id);

// ---------- expenses ----------
export async function saveExpense(db: SQLiteDatabase, input: ExpenseInput, id?: number): Promise<number> {
  let expenseId = id ?? 0;
  await db.withTransactionAsync(async () => {
    const t = now();
    const params = [
      input.occurredAt, monthKey(input.occurredAt), input.totalPaise, input.mySharePaise,
      input.categoryId, input.merchant.trim(), input.note.trim(), input.splitMode,
    ];
    if (id) {
      await db.runAsync(
        `UPDATE expenses SET occurred_at=?, month=?, total_paise=?, my_share_paise=?, category_id=?,
         merchant=?, note=?, split_mode=?, updated_at=?,
         status = CASE WHEN status = 'statement_only' THEN 'confirmed' ELSE status END
         WHERE id=?`, ...params, t, id);
      // Keep settlement info for people who stay in the split.
      const old = await db.getAllAsync<Split>('SELECT person_id, amount_paise, settled_at FROM splits WHERE expense_id=?', id);
      await db.runAsync('DELETE FROM splits WHERE expense_id=?', id);
      for (const s of input.splits) {
        const prev = old.find((o) => o.person_id === s.personId && o.amount_paise === s.amount);
        await db.runAsync('INSERT INTO splits (expense_id, person_id, amount_paise, settled_at) VALUES (?,?,?,?)',
          id, s.personId, s.amount, prev?.settled_at ?? null);
      }
    } else {
      const r = await db.runAsync(
        `INSERT INTO expenses (occurred_at, month, total_paise, my_share_paise, category_id, merchant, note,
         split_mode, status, source, ref, bank, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ...params, input.status ?? 'pending', input.source ?? 'manual', input.ref ?? null, input.bank ?? null, t, t);
      expenseId = r.lastInsertRowId;
      for (const s of input.splits) {
        await db.runAsync('INSERT INTO splits (expense_id, person_id, amount_paise) VALUES (?,?,?)', expenseId, s.personId, s.amount);
      }
    }
    // Learn merchant -> category.
    const key = merchantKey(input.merchant);
    if (key && input.categoryId) {
      await db.runAsync(
        'INSERT INTO merchant_categories (merchant_key, category_id) VALUES (?, ?) ON CONFLICT(merchant_key) DO UPDATE SET category_id=excluded.category_id',
        key, input.categoryId);
    }
  });
  return expenseId;
}

export const deleteExpense = (db: SQLiteDatabase, id: number) =>
  db.runAsync('DELETE FROM expenses WHERE id = ?', id);

export const getExpense = (db: SQLiteDatabase, id: number) =>
  db.getFirstAsync<Expense>('SELECT * FROM expenses WHERE id = ?', id);

export const getSplits = (db: SQLiteDatabase, expenseId: number) =>
  db.getAllAsync<Split>('SELECT person_id, amount_paise, settled_at FROM splits WHERE expense_id = ?', expenseId);

export const listExpensesForMonth = (db: SQLiteDatabase, month: string) =>
  db.getAllAsync<ExpenseRow>(
    `SELECT e.*, c.name AS category_name, c.icon AS category_icon,
       (SELECT COUNT(*) FROM splits s WHERE s.expense_id = e.id) AS split_count
     FROM expenses e LEFT JOIN categories c ON c.id = e.category_id
     WHERE e.month = ? ORDER BY e.occurred_at DESC, e.id DESC`, month);

export interface CategoryTotal { category_id: number | null; name: string | null; icon: string | null; total: number }

export const categoryTotalsForMonth = (db: SQLiteDatabase, month: string) =>
  db.getAllAsync<CategoryTotal>(
    `SELECT e.category_id, c.name, c.icon, SUM(e.my_share_paise) AS total
     FROM expenses e LEFT JOIN categories c ON c.id = e.category_id
     WHERE e.month = ? GROUP BY e.category_id HAVING total > 0 ORDER BY total DESC`, month);

// ---------- money owed to me ----------
export interface PersonBalance { person_id: number; name: string; owed: number; count: number }

export const balances = (db: SQLiteDatabase) =>
  db.getAllAsync<PersonBalance>(
    `SELECT p.id AS person_id, p.name, COALESCE(SUM(s.amount_paise), 0) AS owed, COUNT(s.id) AS count
     FROM people p LEFT JOIN splits s ON s.person_id = p.id AND s.settled_at IS NULL
     GROUP BY p.id ORDER BY owed DESC, p.name COLLATE NOCASE`);

export interface OpenSplit { split_id: number; amount_paise: number; occurred_at: string; merchant: string; note: string; source: string }

export const openSplitsForPerson = (db: SQLiteDatabase, personId: number) =>
  db.getAllAsync<OpenSplit>(
    `SELECT s.id AS split_id, s.amount_paise, e.occurred_at, e.merchant, e.note, e.source
     FROM splits s JOIN expenses e ON e.id = s.expense_id
     WHERE s.person_id = ? AND s.settled_at IS NULL ORDER BY e.occurred_at DESC`, personId);

export const settleSplit = (db: SQLiteDatabase, splitId: number) =>
  db.runAsync('UPDATE splits SET settled_at = ? WHERE id = ?', now(), splitId);

export const settleAllForPerson = (db: SQLiteDatabase, personId: number) =>
  db.runAsync('UPDATE splits SET settled_at = ? WHERE person_id = ? AND settled_at IS NULL', now(), personId);

// ---------- settings ----------
export async function getSetting(db: SQLiteDatabase, key: string): Promise<string | null> {
  const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  return r?.value ?? null;
}

export const setSetting = (db: SQLiteDatabase, key: string, value: string) =>
  db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);

// ---------- matching support ----------
export interface ExpenseCandidateRow { id: number; total_paise: number; occurred_at: string; ref: string | null; status: string }

export const expensesBetween = (db: SQLiteDatabase, from: string, to: string) =>
  db.getAllAsync<ExpenseCandidateRow>(
    'SELECT id, total_paise, occurred_at, ref, status FROM expenses WHERE occurred_at >= ? AND occurred_at <= ?', from, to);

export const expenseByRef = (db: SQLiteDatabase, ref: string) =>
  db.getFirstAsync<ExpenseCandidateRow>('SELECT id, total_paise, occurred_at, ref, status FROM expenses WHERE ref = ?', ref);

/** A captured SMS / statement row confirmed this expense: mark it and fill in details we didn't have. */
export async function confirmExpense(db: SQLiteDatabase, id: number, info: { ref?: string | null; bank?: string | null; merchant?: string }) {
  await db.runAsync(
    `UPDATE expenses SET status = 'confirmed',
       ref = COALESCE(ref, ?), bank = COALESCE(bank, ?),
       merchant = CASE WHEN merchant = '' THEN ? ELSE merchant END,
       updated_at = ? WHERE id = ?`,
    info.ref ?? null, info.bank ?? null, info.merchant ?? '', now(), id);
}

// ---------- captures ----------
export type CaptureStatus = 'new' | 'logged' | 'matched' | 'duplicate' | 'ignored' | 'auto_ignored';

export interface Capture {
  id: number;
  source: string;
  sender: string;
  body: string;
  received_at: string;
  kind: string;
  reason: string | null;
  amount_paise: number;
  merchant: string;
  ref: string | null;
  bank: string | null;
  account: string | null;
  channel: string | null;
  occurred_at: string;
  status: CaptureStatus;
  expense_id: number | null;
}

export const getCapture = (db: SQLiteDatabase, id: number) =>
  db.getFirstAsync<Capture>('SELECT * FROM captures WHERE id = ?', id);

export const listCaptures = (db: SQLiteDatabase, status: CaptureStatus, limit = 200) =>
  db.getAllAsync<Capture>('SELECT * FROM captures WHERE status = ? ORDER BY occurred_at DESC, id DESC LIMIT ?', status, limit);

export async function countNewCaptures(db: SQLiteDatabase): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM captures WHERE status = 'new'");
  return r?.n ?? 0;
}

export const setCaptureStatus = (db: SQLiteDatabase, id: number, status: CaptureStatus, expenseId: number | null = null) =>
  db.runAsync('UPDATE captures SET status = ?, expense_id = COALESCE(?, expense_id) WHERE id = ?', status, expenseId, id);

export const ignoreAllNewCaptures = (db: SQLiteDatabase) =>
  db.runAsync("UPDATE captures SET status = 'ignored' WHERE status = 'new'");

export const pendingExpensesWithAmount = (db: SQLiteDatabase, amount: number) =>
  db.getAllAsync<ExpenseRow>(
    `SELECT e.*, c.name AS category_name, c.icon AS category_icon, 0 AS split_count
     FROM expenses e LEFT JOIN categories c ON c.id = e.category_id
     WHERE e.status = 'pending' AND e.total_paise = ? ORDER BY e.occurred_at DESC LIMIT 5`, amount);

// ---------- bulk actions ----------

/** Set one category on many expenses, and remember it for each of their merchants. Returns the affected months. */
export async function setCategoryForExpenses(db: SQLiteDatabase, ids: number[], categoryId: number | null): Promise<string[]> {
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = await db.getAllAsync<{ merchant: string; month: string }>(
    `SELECT merchant, month FROM expenses WHERE id IN (${marks})`, ...ids);
  await db.withTransactionAsync(async () => {
    await db.runAsync(`UPDATE expenses SET category_id = ?, updated_at = ? WHERE id IN (${marks})`, categoryId, now(), ...ids);
    if (categoryId) {
      for (const r of rows) {
        const key = merchantKey(r.merchant);
        if (!key) continue;
        await db.runAsync(
          'INSERT INTO merchant_categories (merchant_key, category_id) VALUES (?, ?) ON CONFLICT(merchant_key) DO UPDATE SET category_id=excluded.category_id',
          key, categoryId);
      }
    }
  });
  return [...new Set(rows.map((r) => r.month))];
}

/** Log many captured payments as "just me" with one category. Returns the affected months. */
/**
 * Log many captured payments at once, each split equally with the same people (none = just me).
 * categoryId: a category, null = uncategorised, undefined = each merchant's learned category.
 * Returns the affected months.
 */
export async function logCapturesBulk(
  db: SQLiteDatabase, captureIds: number[],
  opts: { categoryId?: number | null; personIds?: number[]; includeMe?: boolean },
): Promise<string[]> {
  const personIds = opts.personIds ?? [];
  const includeMe = personIds.length ? opts.includeMe ?? true : true;
  const months = new Set<string>();
  for (const id of captureIds) {
    const c = await getCapture(db, id);
    if (!c || c.status !== 'new') continue;
    const split = computeSplit({ totalPaise: c.amount_paise, mode: 'equal', includeMe, personIds });
    const expenseId = await saveExpense(db, {
      occurredAt: c.occurred_at, totalPaise: c.amount_paise, mySharePaise: split.myShare,
      categoryId: opts.categoryId === undefined ? await suggestCategory(db, c.merchant) : opts.categoryId,
      merchant: c.merchant, note: '', splitMode: personIds.length ? 'equal' : null,
      splits: split.others.filter((o) => o.amount > 0),
      status: 'confirmed', source: c.source.split(':')[0], ref: c.ref, bank: c.bank,
    });
    await setCaptureStatus(db, id, 'logged', expenseId);
    months.add(monthKey(c.occurred_at));
  }
  return [...months];
}

/** categoryId: a category, null = uncategorised, undefined = use each merchant's learned category. */
export async function logCapturesJustMe(db: SQLiteDatabase, captureIds: number[], categoryId?: number | null): Promise<string[]> {
  return logCapturesBulk(db, captureIds, { categoryId });
}

export async function ignoreCaptures(db: SQLiteDatabase, ids: number[]) {
  if (!ids.length) return;
  await db.runAsync(`UPDATE captures SET status = 'ignored' WHERE status = 'new' AND id IN (${ids.map(() => '?').join(',')})`, ...ids);
}
