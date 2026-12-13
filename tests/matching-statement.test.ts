/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findDuplicateCapture, findExpenseMatch, type ExpenseCandidate } from '../src/lib/matching.ts';
import { parseCsv, parseStatementCsv } from '../src/lib/statement.ts';

const exp = (id: number, total: number, at: string, status = 'pending', ref: string | null = null): ExpenseCandidate =>
  ({ id, total_paise: total, occurred_at: at, status, ref });

describe('findExpenseMatch', () => {
  it('matches by reference first', () => {
    const r = findExpenseMatch({ amountPaise: 999, occurredAt: '2026-12-12T10:00', ref: 'R1' },
      [exp(1, 999, '2026-12-12T10:00'), exp(2, 500, '2026-12-01T10:00', 'confirmed', 'R1')]);
    assert.deepEqual(r, { id: 2 });
  });

  it('matches a pending manual entry by amount and time', () => {
    const r = findExpenseMatch({ amountPaise: 84000, occurredAt: '2026-12-12T20:15', ref: 'X' },
      [exp(1, 84000, '2026-12-12T20:00'), exp(2, 84000, '2026-12-05T20:00')]);
    assert.deepEqual(r, { id: 1 });
  });

  it('ignores confirmed expenses unless asked', () => {
    const r = findExpenseMatch({ amountPaise: 84000, occurredAt: '2026-12-12T20:15', ref: null },
      [exp(1, 84000, '2026-12-12T20:00', 'confirmed')]);
    assert.equal(r, null);
  });

  it('is ambiguous for two equal payments close together', () => {
    const r = findExpenseMatch({ amountPaise: 2000, occurredAt: '2026-12-12T10:30', ref: null },
      [exp(1, 2000, '2026-12-12T10:00'), exp(2, 2000, '2026-12-12T10:45')]);
    assert.ok(r && 'ambiguous' in r);
  });

  it('respects the time window', () => {
    const r = findExpenseMatch({ amountPaise: 2000, occurredAt: '2026-12-12T10:00', ref: null },
      [exp(1, 2000, '2026-12-09T10:00')]);
    assert.equal(r, null);
  });
});

describe('findDuplicateCapture', () => {
  const base = { id: 1, source: 'sms', amount_paise: 25000, occurred_at: '2026-12-12T20:15', received_at: '2026-12-12T20:15', ref: '111' };
  it('same ref is a duplicate', () => {
    assert.equal(findDuplicateCapture({ ...base, source: 'notification:gpay', ref: '111' }, [base]), 1);
  });
  it('SMS + app notification for same amount within 15 min is a duplicate', () => {
    assert.equal(findDuplicateCapture({ ...base, source: 'notification:gpay', ref: null, received_at: '2026-12-12T20:20' }, [base]), 1);
  });
  it('two SMS with the same amount are two real payments', () => {
    assert.equal(findDuplicateCapture({ ...base, ref: '222', received_at: '2026-12-12T20:20' }, [base]), null);
  });
});

describe('statement CSV', () => {
  it('parses quoted cells', () => {
    assert.deepEqual(parseCsv('a,"b, c","d ""e"""\n1,2,3'), [['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
  });

  it('reads a bank statement with Withdrawal / Deposit columns', () => {
    const csv = [
      'Account statement for XX1234',
      '',
      'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
      '12/12/26,UPI-SWIGGY-swiggy@axb-434512345678-Payment,0000434512345678,12/12/26,840.00,,10000.00',
      '13/12/26,NEFT CR-SALARY,,13/12/26,,50000.00,60000.00',
      '14/12/26,"POS 4321XXXX AMAZON IN",,14/12/26,"1,299.00",,58701.00',
    ].join('\n');
    const r = parseStatementCsv(csv, new Date(2026, 11, 20));
    assert.equal(r.error, undefined);
    assert.equal(r.rows.length, 2);
    assert.equal(r.creditsSkipped, 1);
    assert.deepEqual(r.rows[0], {
      occurredAt: '2026-12-12T12:00', amountPaise: 84000,
      description: 'UPI-SWIGGY-swiggy@axb-434512345678-Payment', merchant: 'SWIGGY', ref: '0000434512345678',
    });
    assert.equal(r.rows[1].amountPaise, 129900);
    assert.match(r.rows[1].merchant, /AMAZON/);
  });

  it('reads a card statement with Amount + Dr/Cr', () => {
    const csv = 'Transaction Date,Details,Amount (INR),Type\n12-Dec-2026,ZOMATO,"2,350.00",Dr\n15-Dec-2026,PAYMENT RECEIVED,15000.00,Cr\n';
    const r = parseStatementCsv(csv, new Date(2026, 11, 20));
    assert.equal(r.rows.length, 1);
    assert.equal(r.rows[0].amountPaise, 235000);
    assert.equal(r.creditsSkipped, 1);
  });

  it('reports a missing header', () => {
    assert.ok(parseStatementCsv('foo,bar\n1,2').error);
  });
});
