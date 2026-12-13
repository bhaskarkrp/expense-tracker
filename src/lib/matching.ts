// Matching rules between captured transactions (SMS / notifications / statement rows)
// and expenses you already logged. Pure functions.

import { fromLocalStamp } from './dates.ts';

const HOUR = 3600 * 1000;

export interface ExpenseCandidate {
  id: number;
  total_paise: number;
  occurred_at: string;
  ref: string | null;
  status: string;
}

export interface TxnLike {
  amountPaise: number;
  occurredAt: string;
  ref: string | null;
}

export type MatchResult = { id: number } | { ambiguous: number[] } | null;

const diff = (a: string, b: string) => Math.abs(fromLocalStamp(a).getTime() - fromLocalStamp(b).getTime());

/**
 * Find the expense a captured transaction belongs to.
 * 1. Same bank reference number → certain match.
 * 2. Same amount within `windowHours`, among `statuses` → closest one,
 *    unless two are about equally close (then ambiguous: ask the user).
 */
export function findExpenseMatch(
  txn: TxnLike,
  candidates: ExpenseCandidate[],
  opts: { windowHours?: number; statuses?: string[]; exclude?: Set<number> } = {},
): MatchResult {
  const { windowHours = 48, statuses = ['pending'], exclude } = opts;
  const pool = candidates.filter((c) => !exclude?.has(c.id));

  if (txn.ref) {
    const byRef = pool.find((c) => c.ref === txn.ref);
    if (byRef) return { id: byRef.id };
  }

  const close = pool
    .filter((c) => statuses.includes(c.status) && c.total_paise === txn.amountPaise && !(c.ref && txn.ref && c.ref !== txn.ref))
    .map((c) => ({ c, d: diff(c.occurred_at, txn.occurredAt) }))
    .filter((x) => x.d <= windowHours * HOUR)
    .sort((a, b) => a.d - b.d);

  if (close.length === 0) return null;
  if (close.length === 1) return { id: close[0].c.id };
  // Two candidates within an hour of each other: can't tell which one.
  if (close[1].d - close[0].d < HOUR) return { ambiguous: close.map((x) => x.c.id) };
  return { id: close[0].c.id };
}

export interface CaptureLike {
  id: number;
  source: string; // 'sms' | 'notification:<pkg>' | ...
  amount_paise: number;
  occurred_at: string;
  received_at: string;
  ref: string | null;
}

/**
 * The same payment often arrives twice: bank SMS + GPay/PhonePe notification.
 * Duplicate when the reference matches, or when a different kind of source
 * reports the same amount within 15 minutes.
 */
export function findDuplicateCapture(
  incoming: Omit<CaptureLike, 'id'>,
  existing: CaptureLike[],
): number | null {
  const kind = (s: string) => s.split(':')[0];
  for (const e of existing) {
    if (incoming.ref && e.ref && incoming.ref === e.ref) return e.id;
  }
  for (const e of existing) {
    if (e.amount_paise !== incoming.amount_paise) continue;
    if (kind(e.source) === kind(incoming.source)) continue;
    if (diff(e.received_at, incoming.received_at) <= 15 * 60 * 1000) return e.id;
  }
  return null;
}
