/// <reference types="node" />
// End-to-end flows against a real SQLite database (the app's own migrations and queries).
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { SQLiteDatabase } from 'expo-sqlite';
import { createTestDb } from './helpers/db.ts';
import { migrate } from '../src/db/schema.ts';
import {
  addPerson, balances, categoryTotalsForMonth, getExpense, listCaptures, listCategories,
  saveExpense, settleAllForPerson, suggestCategory,
} from '../src/db/repo.ts';
import { ingestOne } from '../src/services/ingestCore.ts';
import { importStatement } from '../src/services/statementCore.ts';
import { computeSplit } from '../src/lib/split.ts';

let db: SQLiteDatabase;
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

beforeEach(async () => {
  db = createTestDb();
  await migrate(db);
});

describe('migrations', () => {
  it('creates default categories and is safe to run twice', async () => {
    await migrate(db);
    const cats = await listCategories(db);
    assert.equal(cats.length, 12);
  });
});

describe('manual expense + split', () => {
  it('stores my share, records who owes me, and settles', async () => {
    await addPerson(db, 'Rahul');
    await addPerson(db, 'Priya');
    const [rahul, priya] = [1, 2];
    const split = computeSplit({ totalPaise: 90000, mode: 'equal', includeMe: true, personIds: [rahul, priya] });
    const food = (await listCategories(db))[0].id;
    await saveExpense(db, {
      occurredAt: '2026-12-12T20:00', totalPaise: 90000, mySharePaise: split.myShare, categoryId: food,
      merchant: 'Swiggy', note: '', splitMode: 'equal', splits: split.others,
    });

    const totals = await categoryTotalsForMonth(db, '2026-12');
    assert.equal(totals[0].total, 30000);
    let b = await balances(db);
    assert.equal(b.find((x) => x.name === 'Rahul')!.owed, 30000);

    await settleAllForPerson(db, rahul);
    b = await balances(db);
    assert.equal(b.find((x) => x.name === 'Rahul')!.owed, 0);
    assert.equal(b.find((x) => x.name === 'Priya')!.owed, 30000);

    // Learned category for the merchant.
    assert.equal(await suggestCategory(db, '  swiggy '), food);
  });
});

describe('SMS capture flow', () => {
  const sbi = (ref: string, amount = '250.0') =>
    `Dear UPI user A/C X1234 debited by ${amount} on date 12Dec26 trf to SWIGGY Refno ${ref}. If not u? call 1800111109. -SBI`;

  it('a new debit SMS lands in the inbox', async () => {
    const r = await ingestOne(db, { source: 'sms', sender: 'VM-SBIUPI', body: sbi('434512345678'), timestamp: at(2026, 12, 12, 20, 15) });
    assert.equal(r, 'new');
    const items = await listCaptures(db, 'new');
    assert.equal(items.length, 1);
    assert.equal(items[0].amount_paise, 25000);
    assert.equal(items[0].merchant, 'SWIGGY');
  });

  it('the same SMS from the live receiver and from the inbox scan is stored once', async () => {
    await ingestOne(db, { source: 'sms', sender: 'VM-SBIUPI', body: sbi('1'.repeat(12)), timestamp: at(2026, 12, 12, 20, 15) });
    const again = await ingestOne(db, { source: 'sms', sender: 'SBIUPI', body: sbi('1'.repeat(12)), timestamp: at(2026, 12, 12, 20, 16) });
    assert.equal(again, 'skipped');
  });

  it('SMS + GPay notification for one payment counts once', async () => {
    await ingestOne(db, { source: 'sms', sender: 'VM-SBIUPI', body: sbi('434512345678'), timestamp: at(2026, 12, 12, 20, 15) });
    const r = await ingestOne(db, {
      source: 'notification:com.google.android.apps.nbu.paisa.user', sender: 'com.google.android.apps.nbu.paisa.user',
      body: 'Payment successful\n₹250 paid to Swiggy', timestamp: at(2026, 12, 12, 20, 16),
    });
    assert.equal(r, 'duplicate');
    assert.equal((await listCaptures(db, 'new')).length, 1);
  });

  it('confirms an expense I added by hand before the SMS arrived', async () => {
    const id = await saveExpense(db, {
      occurredAt: '2026-12-12T20:00', totalPaise: 25000, mySharePaise: 25000, categoryId: null,
      merchant: '', note: 'lunch', splitMode: null, splits: [],
    });
    assert.equal((await getExpense(db, id))!.status, 'pending');
    const r = await ingestOne(db, { source: 'sms', sender: 'VM-SBIUPI', body: sbi('434512345678'), timestamp: at(2026, 12, 12, 21, 0) });
    assert.equal(r, 'matched');
    const e = (await getExpense(db, id))!;
    assert.equal(e.status, 'confirmed');
    assert.equal(e.merchant, 'SWIGGY');
    assert.equal((await listCaptures(db, 'new')).length, 0);
  });

  it('drops OTPs and money received; keeps card-bill payments as skipped', async () => {
    assert.equal(await ingestOne(db, { source: 'sms', sender: 'VM-SBIOTP', body: 'OTP for txn of Rs.100 is 123456', timestamp: at(2026, 12, 12) }), 'skipped');
    assert.equal(await ingestOne(db, { source: 'sms', sender: 'VM-SBIINB', body: 'Your A/C X1234 has been credited by Rs.500.00 on 12/12/26', timestamp: at(2026, 12, 12) }), 'skipped');
    const bill = await ingestOne(db, { source: 'sms', sender: 'VM-HDFCBK', body: 'Rs.15,000.00 debited from a/c **1234 on 12-12-26 towards HDFC Bank Credit Card payment.', timestamp: at(2026, 12, 12) });
    assert.equal(bill, 'auto_ignored');
  });
});

describe('statement import', () => {
  const csv = [
    'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
    '12/12/26,UPI-SWIGGY-swiggy@axb-434512345678-Payment,0000434512345678,12/12/26,250.00,,10000.00',
    '13/12/26,UPI-CHAIWALA-chai@ybl-434500009999-Tea,0000434500009999,13/12/26,40.00,,9960.00',
    '14/12/26,NEFT CR-SALARY,,14/12/26,,50000.00,59960.00',
    '15/12/26,CC PAYMENT HDFC CARD,,15/12/26,15000.00,,44960.00',
  ].join('\n');

  it('confirms pending entries, adds missed ones, skips credits and card bills', async () => {
    const pendingId = await saveExpense(db, {
      occurredAt: '2026-12-12T13:00', totalPaise: 25000, mySharePaise: 25000, categoryId: null,
      merchant: 'Swiggy', note: '', splitMode: null, splits: [],
    });
    const s = await importStatement(db, csv);
    assert.equal(s.confirmed, 1);
    assert.equal(s.added, 1);
    assert.equal(s.creditsSkipped, 1);
    assert.equal(s.billPaymentsSkipped, 1);
    assert.equal((await getExpense(db, pendingId))!.status, 'confirmed');

    // Importing the same file again adds nothing.
    const again = await importStatement(db, csv);
    assert.equal(again.added, 0);
    assert.equal(again.alreadyHad, 2);
  });
});

describe('Check SMS scan', () => {
  it('imports missed debits and explains every message', async () => {
    const { scanMessages, forceToInbox } = await import('../src/services/ingestCore.ts');
    const msgs = [
      { sender: 'VM-SBIUPI', body: 'Dear UPI user A/C X1234 debited by 120.0 on date 02Dec26 trf to CHAI POINT Refno 434500000001. -SBI', timestamp: at(2026, 12, 2, 9) },
      { sender: 'VM-SBIINB', body: 'Your A/C X1234 has been credited by Rs.500.00 on 03/12/26', timestamp: at(2026, 12, 3, 9) },
      { sender: 'VM-HDFCBK', body: 'Rs.15,000.00 debited from a/c **1234 on 04-12-26 towards HDFC Bank Credit Card payment.', timestamp: at(2026, 12, 4, 9) },
      { sender: 'VM-SBIOTP', body: 'OTP for txn of Rs.100 is 123456', timestamp: at(2026, 12, 5, 9) },
    ];
    const items = await scanMessages(db, msgs);
    assert.equal(items.length, 3); // OTP hidden
    assert.deepEqual(items.map((i) => i.status), ['skipped', 'not_payment', 'inbox']);
    assert.equal((await listCaptures(db, 'new')).length, 1);

    // Scanning again changes nothing.
    const again = await scanMessages(db, msgs);
    assert.equal(again.filter((i) => i.status === 'inbox').length, 1);

    // A message the parser didn't treat as a payment can be pushed to the Inbox.
    await forceToInbox(db, msgs[1]);
    assert.equal((await listCaptures(db, 'new')).length, 2);
  });
});

describe('bulk category', () => {
  it('re-categorises many expenses and learns their merchants', async () => {
    const { setCategoryForExpenses } = await import('../src/db/repo.ts');
    const cats = await listCategories(db);
    const base = { totalPaise: 100, mySharePaise: 100, categoryId: null, note: '', splitMode: null, splits: [] };
    const a = await saveExpense(db, { ...base, occurredAt: '2026-12-01T10:00', merchant: 'Zepto' });
    const b = await saveExpense(db, { ...base, occurredAt: '2026-11-30T10:00', merchant: 'Blinkit' });
    const months = await setCategoryForExpenses(db, [a, b], cats[1].id);
    assert.deepEqual(months.sort(), ['2026-11', '2026-12']);
    assert.equal((await getExpense(db, a))!.category_id, cats[1].id);
    assert.equal(await suggestCategory(db, 'blinkit'), cats[1].id);
  });

  it('logs many inbox payments at once with one category', async () => {
    const { logCapturesJustMe } = await import('../src/db/repo.ts');
    const sms = (ref: string, amt: string) => ({ source: 'sms', sender: 'VM-SBIUPI', timestamp: at(2026, 12, 12, 20),
      body: `Dear UPI user A/C X1234 debited by ${amt} on date 12Dec26 trf to SHOP${ref} Refno 43451234${ref}. -SBI` });
    await ingestOne(db, sms('1001', '100.0'));
    await ingestOne(db, sms('1002', '200.0'));
    const ids = (await listCaptures(db, 'new')).map((c) => c.id);
    const food = (await listCategories(db))[0].id;
    await logCapturesJustMe(db, ids, food);
    assert.equal((await listCaptures(db, 'new')).length, 0);
    const totals = await categoryTotalsForMonth(db, '2026-12');
    assert.equal(totals[0].category_id, food);
    assert.equal(totals[0].total, 30000);
  });
});

describe('bulk split from inbox', () => {
  it('splits each selected payment equally and logs my share with one category', async () => {
    const { logCapturesBulk } = await import('../src/db/repo.ts');
    await addPerson(db, 'Rahul');
    await addPerson(db, 'Priya');
    const sms = (ref: string, amt: string) => ({ source: 'sms', sender: 'VM-SBIUPI', timestamp: at(2026, 12, 12, 20),
      body: `Dear UPI user A/C X1234 debited by ${amt} on date 12Dec26 trf to CAFE${ref} Refno 43451234${ref}. -SBI` });
    await ingestOne(db, sms('2001', '300.0'));
    await ingestOne(db, sms('2002', '100.0'));
    const ids = (await listCaptures(db, 'new')).map((c) => c.id);
    const food = (await listCategories(db))[0].id;
    await logCapturesBulk(db, ids, { categoryId: food, personIds: [1, 2], includeMe: true });
    const totals = await categoryTotalsForMonth(db, '2026-12');
    assert.equal(totals[0].total, 10000 + 3334); // ₹100 + ₹33.34 (leftover paise to me)
    const b = await balances(db);
    assert.equal(b.find((x) => x.name === 'Rahul')!.owed, 10000 + 3333);
  });
});
