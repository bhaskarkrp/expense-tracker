/// <reference types="node" />
// Builds a demo expenses.db with made-up data (for screenshots), using the app's own
// migrations and queries. Usage:
//   node --experimental-strip-types --experimental-sqlite --no-warnings \
//     --import ./tests/helpers/resolve-ts.mjs scripts/make-demo-db.ts <out.db> [YYYY-MM]
import { rmSync } from 'node:fs';
import { createTestDb } from '../tests/helpers/db.ts';
import { migrate } from '../src/db/schema.ts';
import { addGroup, addPerson, listCategories, saveExpense, settleSplit } from '../src/db/repo.ts';
import { computeSplit } from '../src/lib/split.ts';
import { shiftMonth } from '../src/lib/dates.ts';

const out = process.argv[2] ?? 'demo.db';
const month = process.argv[3] ?? new Date().toISOString().slice(0, 7);
const prev = shiftMonth(month, -1);
rmSync(out, { force: true });
const db = createTestDb(out);
await migrate(db);

for (const n of ['Rahul', 'Priya', 'Aman', 'Neha']) await addPerson(db, n);
const [RAHUL, PRIYA, AMAN, NEHA] = [1, 2, 3, 4];
await addGroup(db, 'Flatmates', [RAHUL, AMAN]);
await addGroup(db, 'Goa trip', [RAHUL, PRIYA, NEHA]);

const cats = Object.fromEntries((await listCategories(db)).map((c) => [c.name, c.id]));
const rs = (r: number) => Math.round(r * 100);

async function add(m: string, day: number, time: string, rupees: number, merchant: string, category: string,
  o: { note?: string; with?: number[]; status?: 'pending' | 'confirmed' | 'statement_only'; source?: string } = {}) {
  const total = rs(rupees);
  const split = computeSplit({ totalPaise: total, mode: 'equal', includeMe: true, personIds: o.with ?? [] });
  return saveExpense(db, {
    occurredAt: `${m}-${String(day).padStart(2, '0')}T${time}`, totalPaise: total, mySharePaise: split.myShare,
    categoryId: cats[category], merchant, note: o.note ?? '', splitMode: o.with?.length ? 'equal' : null,
    splits: split.others, status: o.status ?? 'confirmed', source: o.source ?? 'sms',
  });
}

// ---- current month ----
await add(month, 1, '10:05', 24000, 'Landlord', 'Rent', { note: 'December rent', with: [RAHUL, AMAN] });
await add(month, 2, '21:14', 640, 'SWIGGY', 'Food & Dining');
await add(month, 3, '18:40', 1284, 'BLINKIT', 'Groceries');
await add(month, 4, '09:22', 312, 'UBER INDIA', 'Transport');
await add(month, 5, '07:00', 649, 'NETFLIX', 'Subscriptions');
await add(month, 6, '22:30', 1860, 'ZOMATO', 'Food & Dining', { note: 'Friday dinner', with: [PRIYA, NEHA] });
await add(month, 7, '08:15', 2000, 'INDIAN OIL', 'Fuel');
await add(month, 8, '11:02', 599, 'AIRTEL', 'Bills & Utilities');
const movie = await add(month, 9, '19:45', 1100, 'PVR CINEMAS', 'Entertainment', { note: 'Movie night', with: [AMAN] });
await add(month, 10, '13:20', 430, 'APOLLO PHARMACY', 'Health');
await add(month, 11, '16:05', 60, '', 'Food & Dining', { note: 'Chai at office', status: 'pending', source: 'manual' });
await add(month, 12, '15:10', 2499, 'AMAZON', 'Shopping');
await add(month, 12, '20:30', 18600, 'INDIGO', 'Travel', { note: 'Goa flights', with: [RAHUL, PRIYA, NEHA] });
await add(month, 13, '12:00', 2150, 'DMART', 'Groceries', { status: 'statement_only', source: 'statement' });
// Aman paid back for the movie.
const split = await db.getFirstAsync<{ id: number }>('SELECT id FROM splits WHERE expense_id = ?', movie);
if (split) await settleSplit(db, split.id);

// ---- previous month (for the month switcher) ----
await add(prev, 1, '10:00', 24000, 'Landlord', 'Rent', { note: 'November rent', with: [RAHUL, AMAN] });
await add(prev, 9, '20:00', 980, 'SWIGGY', 'Food & Dining');
await add(prev, 15, '11:00', 3400, 'MYNTRA', 'Shopping');
await add(prev, 22, '09:00', 1500, 'HP PETROL', 'Fuel');
await db.execAsync(`UPDATE splits SET settled_at = '${prev}-28T10:00' WHERE expense_id IN (SELECT id FROM expenses WHERE month = '${prev}')`);

// Single-file database (no WAL) so it can be copied onto a device.
await db.execAsync('PRAGMA journal_mode = DELETE;');
db.close();
console.log(`Wrote ${out} (${month} + ${prev})`);
