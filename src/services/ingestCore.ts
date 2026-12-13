import type { SQLiteDatabase } from 'expo-sqlite';
import type { RawCapture } from '../../modules/expense-capture';
import { type Capture, confirmExpense, expenseByRef, expensesBetween } from '../db/repo';
import { fromLocalStamp, toLocalStamp } from '../lib/dates';
import { findDuplicateCapture, findExpenseMatch } from '../lib/matching';
import { parseMessage } from '../lib/parser';

// Database-only part of capture handling (no React Native imports, so it can be tested in Node).

const DAY = 24 * 3600 * 1000;

/** Stable hash so the same SMS from the live receiver and from the inbox scan is stored once. */
export function hashOf(sender: string, body: string): string {
  const s = sender.replace(/^[A-Z]{2}-/, '').toUpperCase() + '|' + body.replace(/\s+/g, ' ').trim();
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = (Math.imul(h2, 33) + c) | 0;
  }
  return (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16) + s.length;
}

// Not stored at all: OTPs, promos, money received.
const DROP = new Set(['otp', 'no_amount', 'not_transaction', 'credit']);

export type IngestOutcome = 'skipped' | 'new' | 'matched' | 'duplicate' | 'auto_ignored';

export async function ingestOne(db: SQLiteDatabase, raw: Omit<RawCapture, 'id'>): Promise<IngestOutcome> {
  const hash = hashOf(raw.sender, raw.body);
  const exists = await db.getFirstAsync('SELECT id FROM captures WHERE body_hash = ?', hash);
  if (exists) return 'skipped';

  const receivedAt = new Date(raw.timestamp);
  const p = parseMessage(raw.sender, raw.body, receivedAt);
  if (p.kind === 'ignore' && DROP.has(p.reason ?? '')) return 'skipped';

  let status: IngestOutcome = p.kind === 'debit' ? 'new' : 'auto_ignored';
  let expenseId: number | null = null;
  const receivedStamp = toLocalStamp(receivedAt);

  if (p.kind === 'debit') {
    // 1. Same payment already captured from another source (SMS + GPay notification)?
    const from = toLocalStamp(new Date(raw.timestamp - DAY));
    const recent = await db.getAllAsync<Capture>(
      "SELECT * FROM captures WHERE kind = 'debit' AND received_at >= ? AND status != 'duplicate'", from);
    const dupId = findDuplicateCapture(
      { source: raw.source, amount_paise: p.amountPaise, occurred_at: p.occurredAt, received_at: receivedStamp, ref: p.ref },
      recent,
    );
    if (dupId) {
      status = 'duplicate';
      const original = recent.find((c) => c.id === dupId)!;
      // Fill in what the first message lacked (SMS has the ref, app notification has a nicer name).
      await db.runAsync(
        `UPDATE captures SET ref = COALESCE(ref, ?),
           merchant = CASE WHEN merchant = '' OR merchant LIKE '%.%' THEN COALESCE(NULLIF(?, ''), merchant) ELSE merchant END
         WHERE id = ?`, p.ref, p.merchant, dupId);
      if (original.expense_id) await confirmExpense(db, original.expense_id, { ref: p.ref, bank: p.bank });
      expenseId = original.expense_id;
    } else {
      // 2. Already logged it by hand (pending) or via a statement?
      const byRef = p.ref ? await expenseByRef(db, p.ref) : null;
      if (byRef) {
        status = 'matched';
        expenseId = byRef.id;
      } else {
        const t = fromLocalStamp(p.occurredAt).getTime();
        const cands = await expensesBetween(db, toLocalStamp(new Date(t - 3 * DAY)), toLocalStamp(new Date(t + 3 * DAY)));
        const m = findExpenseMatch({ amountPaise: p.amountPaise, occurredAt: p.occurredAt, ref: p.ref }, cands,
          { statuses: ['pending', 'statement_only'] });
        if (m && 'id' in m) {
          status = 'matched';
          expenseId = m.id;
        }
      }
      if (expenseId) await confirmExpense(db, expenseId, { ref: p.ref, bank: p.bank, merchant: p.merchant });
    }
  }

  await db.runAsync(
    `INSERT OR IGNORE INTO captures (body_hash, source, sender, body, received_at, kind, reason, amount_paise, merchant,
       ref, bank, account, channel, occurred_at, status, expense_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    hash, raw.source, raw.sender, raw.body, receivedStamp, p.kind, p.reason ?? null, p.amountPaise, p.merchant,
    p.ref, p.bank, p.account, p.channel, p.occurredAt, status, expenseId, toLocalStamp(new Date()));
  return status;
}


// ---------- "Check SMS": what happened to every bank message in a period ----------

export type ScanStatus = 'logged' | 'inbox' | 'duplicate' | 'ignored' | 'skipped' | 'not_payment';

export interface ScanItem {
  sender: string;
  body: string;
  timestamp: number;
  amountPaise: number;
  merchant: string;
  status: ScanStatus;
  /** Parser reason for skipped / not_payment items. */
  reason: string | null;
  captureId: number | null;
  expenseId: number | null;
}

const STATUS_MAP: Record<string, ScanStatus> = {
  new: 'inbox', logged: 'logged', matched: 'logged', duplicate: 'duplicate', ignored: 'ignored', auto_ignored: 'skipped',
};

/** Imports anything missed from these messages, then reports what happened to each. Newest first. */
export async function scanMessages(
  db: SQLiteDatabase,
  messages: { sender: string; body: string; timestamp: number }[],
): Promise<ScanItem[]> {
  const sorted = [...messages].sort((a, b) => a.timestamp - b.timestamp);
  const out: ScanItem[] = [];
  for (const m of sorted) {
    await ingestOne(db, { ...m, source: 'sms' });
    const cap = await db.getFirstAsync<{ id: number; status: string; reason: string | null; amount_paise: number; merchant: string; expense_id: number | null }>(
      'SELECT id, status, reason, amount_paise, merchant, expense_id FROM captures WHERE body_hash = ?', hashOf(m.sender, m.body));
    if (cap) {
      out.push({
        ...m, amountPaise: cap.amount_paise, merchant: cap.merchant, status: STATUS_MAP[cap.status] ?? 'skipped',
        reason: cap.reason, captureId: cap.id, expenseId: cap.expense_id,
      });
    } else {
      const p = parseMessage(m.sender, m.body, new Date(m.timestamp));
      if (p.reason === 'otp') continue; // never list OTPs
      out.push({ ...m, amountPaise: p.amountPaise, merchant: p.merchant, status: 'not_payment', reason: p.reason ?? null, captureId: null, expenseId: null });
    }
  }
  return out.reverse();
}

/** "Log it anyway": put a message the parser skipped into the Inbox as a payment. */
export async function forceToInbox(db: SQLiteDatabase, m: { sender: string; body: string; timestamp: number }): Promise<number> {
  const hash = hashOf(m.sender, m.body);
  const existing = await db.getFirstAsync<{ id: number }>('SELECT id FROM captures WHERE body_hash = ?', hash);
  if (existing) {
    await db.runAsync("UPDATE captures SET status = 'new', kind = 'debit' WHERE id = ?", existing.id);
    return existing.id;
  }
  const at = new Date(m.timestamp);
  const p = parseMessage(m.sender, m.body, at);
  const r = await db.runAsync(
    `INSERT INTO captures (body_hash, source, sender, body, received_at, kind, reason, amount_paise, merchant,
       ref, bank, account, channel, occurred_at, status, expense_id, created_at)
     VALUES (?,?,?,?,?,'debit',?,?,?,?,?,?,?,?,'new',NULL,?)`,
    hash, 'sms', m.sender, m.body, toLocalStamp(at), p.reason ?? null, p.amountPaise, p.merchant,
    p.ref, p.bank, p.account, p.channel, p.occurredAt, toLocalStamp(new Date()));
  return r.lastInsertRowId;
}
