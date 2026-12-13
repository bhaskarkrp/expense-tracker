import type { SQLiteDatabase } from 'expo-sqlite';
import { confirmExpense, expensesBetween, saveExpense, suggestCategory } from '../db/repo';
import { fromLocalStamp, monthKey, toLocalStamp } from '../lib/dates';
import { findExpenseMatch } from '../lib/matching';
import { parseStatementCsv } from '../lib/statement';

export interface ImportSummary {
  rows: number;
  confirmed: number;   // pending manual entries now confirmed
  alreadyHad: number;  // already confirmed (SMS) or imported before
  added: number;       // not logged anywhere: added as "⚠️ Review"
  creditsSkipped: number;
  billPaymentsSkipped: number;
  unreadable: number;
  months: string[];
}

const DAY = 24 * 3600 * 1000;
const CARD_BILL = /credit ?card (bill|payment)|cc ?payment|card ?bill|payment received|autopay.*card|BBPS.*card/i;

export async function importStatement(db: SQLiteDatabase, text: string): Promise<ImportSummary> {
  const parsed = parseStatementCsv(text);
  if (parsed.error) throw new Error(parsed.error);

  const summary: ImportSummary = {
    rows: parsed.rows.length, confirmed: 0, alreadyHad: 0, added: 0,
    creditsSkipped: parsed.creditsSkipped, billPaymentsSkipped: 0, unreadable: parsed.unreadable, months: [],
  };
  if (!parsed.rows.length) return summary;

  const times = parsed.rows.map((r) => fromLocalStamp(r.occurredAt).getTime());
  const from = toLocalStamp(new Date(Math.min(...times) - 3 * DAY));
  const to = toLocalStamp(new Date(Math.max(...times) + 3 * DAY));
  const candidates = await expensesBetween(db, from, to);
  const used = new Set<number>();
  const months = new Set<string>();

  // No outer transaction: saveExpense opens its own, and SQLite can't nest them.
  {
    for (const row of parsed.rows) {
      if (CARD_BILL.test(row.description)) { summary.billPaymentsSkipped++; continue; }
      const m = findExpenseMatch({ amountPaise: row.amountPaise, occurredAt: row.occurredAt, ref: row.ref }, candidates,
        { windowHours: 72, statuses: ['pending', 'confirmed', 'statement_only'], exclude: used });
      const matchId = m && 'id' in m ? m.id : m && 'ambiguous' in m ? m.ambiguous.find((id) => !used.has(id)) : undefined;
      if (matchId) {
        used.add(matchId);
        const c = candidates.find((x) => x.id === matchId)!;
        if (c.status === 'pending') {
          await confirmExpense(db, matchId, { ref: row.ref, merchant: row.merchant });
          summary.confirmed++;
          months.add(monthKey(c.occurred_at));
        } else summary.alreadyHad++;
        continue;
      }
      const id = await saveExpense(db, {
        occurredAt: row.occurredAt, totalPaise: row.amountPaise, mySharePaise: row.amountPaise,
        categoryId: await suggestCategory(db, row.merchant), merchant: row.merchant, note: row.description.slice(0, 120),
        splitMode: null, splits: [], status: 'statement_only', source: 'statement', ref: row.ref,
      });
      used.add(id);
      summary.added++;
      months.add(monthKey(row.occurredAt));
    }
  }
  summary.months = [...months].sort();
  return summary;
}
