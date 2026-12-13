/// <reference types="node" />
// Sample messages follow the formats these banks use; numbers are made up.
// Add your own real samples (mask account numbers) to SAMPLES to lock in behaviour.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMessage } from '../src/lib/parser.ts';

const RECEIVED = new Date(2026, 11, 12, 20, 15); // 12 Dec 2026, 8:15 pm

interface Sample {
  name: string; sender: string; body: string;
  kind: 'debit' | 'ignore'; amount?: number; merchant?: RegExp; ref?: string; bank?: string; date?: string; reason?: string;
}

const SAMPLES: Sample[] = [
  // ---------- SBI ----------
  { name: 'SBI UPI debit', sender: 'VM-SBIUPI',
    body: 'Dear UPI user A/C X1234 debited by 250.0 on date 12Dec26 trf to SWIGGY Refno 434512345678. If not u? call 1800111109. -SBI',
    kind: 'debit', amount: 25000, merchant: /swiggy/i, ref: '434512345678', bank: 'SBI', date: '2026-12-12T20:15' },
  { name: 'SBI credit card spend', sender: 'AD-SBICRD',
    body: 'Rs.1,499.00 spent on your SBI Credit Card ending 5678 at AMAZON on 11/12/26. Trxn. not done by you? Report at https://sbicard.com/Dispute',
    kind: 'debit', amount: 149900, merchant: /amazon/i, bank: 'SBI', date: '2026-12-11T12:00' },
  { name: 'SBI account credit (salary)', sender: 'VM-SBIINB',
    body: 'Dear Customer, Your A/C X1234 has been credited by Rs.50,000.00 on 12/12/26 by NEFT. -SBI',
    kind: 'ignore', reason: 'credit' },
  { name: 'SBI OTP', sender: 'VM-SBIOTP',
    body: 'OTP for txn of Rs.1,499.00 at AMAZON on SBI card ending 5678 is 482913. Do not share it with anyone.',
    kind: 'ignore', reason: 'otp' },

  // ---------- HDFC ----------
  { name: 'HDFC UPI sent (multi-line)', sender: 'AX-HDFCBK',
    body: 'Sent Rs.840.00\nFrom HDFC Bank A/C *1234\nTo SWIGGY LIMITED\nOn 12/12/26\nRef 434598765432\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808',
    kind: 'debit', amount: 84000, merchant: /swiggy limited/i, ref: '434598765432', bank: 'HDFC' },
  { name: 'HDFC credit card spend', sender: 'JD-HDFCBK',
    body: 'Spent Rs.2,350.00 From HDFC Bank Card x9876 At ZOMATO On 2026-12-12:20:10:33 Bal Rs.45,000 Not You? Call 18002586161/SMS BLOCK CC 9876 to 7308080808',
    kind: 'debit', amount: 235000, merchant: /zomato/i, bank: 'HDFC' },
  { name: 'HDFC debit to VPA', sender: 'VM-HDFCBK',
    body: 'Rs.500.00 debited from a/c **1234 on 10-12-26 to VPA rahul.k@okaxis(UPI Ref No 434511112222). Not you? Call 18002586161',
    kind: 'debit', amount: 50000, merchant: /^rahul\.k$/i, ref: '434511112222', date: '2026-12-10T12:00' },
  { name: 'HDFC debit to merchant VPA', sender: 'VM-HDFCBK',
    body: 'Rs.840.00 debited from HDFC Bank a/c **1234 on 14/12/26 to VPA zomato@hdfcbank(UPI Ref No 434598100004).',
    kind: 'debit', amount: 84000, merchant: /^zomato$/i, ref: '434598100004', bank: 'HDFC' },
  { name: 'HDFC card bill payment', sender: 'VM-HDFCBK',
    body: 'Rs.15,000.00 debited from a/c **1234 on 12-12-26 towards HDFC Bank Credit Card payment. Avl bal Rs.20,000',
    kind: 'ignore', reason: 'card_bill' },
  { name: 'HDFC card payment received (credit)', sender: 'VM-HDFCBK',
    body: 'Payment of Rs.15,000.00 has been received towards your HDFC Bank Credit Card xx9876 on 12-12-26. Thank you.',
    kind: 'ignore' },
  { name: 'HDFC autopay reminder', sender: 'VM-HDFCBK',
    body: 'Rs.649.00 will be debited from a/c **1234 on 15-12-26 for NETFLIX autopay. To cancel visit ...',
    kind: 'ignore', reason: 'reminder' },

  // ---------- ICICI ----------
  { name: 'ICICI UPI debit', sender: 'JM-ICICIT',
    body: 'ICICI Bank Acct XX123 debited for Rs 250.00 on 12-Dec-26; SWIGGY credited. UPI:434533334444. Call 18002662 for dispute. SMS BLOCK 123 to 9215676766.',
    kind: 'debit', amount: 25000, merchant: /^swiggy$/i, ref: '434533334444', bank: 'ICICI' },
  { name: 'ICICI credit card spend', sender: 'VM-ICICIT',
    body: 'INR 1,299.00 spent using ICICI Bank Card XX4321 on 12-Dec-26 on AMAZON PAY. Avl Limit: INR 85,000.00. If not you, call 1800 2662/SMS BLOCK 4321 to 9215676766',
    kind: 'debit', amount: 129900, merchant: /amazon pay/i, bank: 'ICICI' },
  { name: 'ICICI declined', sender: 'VM-ICICIT',
    body: 'Transaction of INR 5,000.00 on ICICI Bank Card XX4321 at FLIPKART has been declined due to insufficient limit.',
    kind: 'ignore', reason: 'not_completed' },

  // ---------- slice ----------
  { name: 'slice UPI', sender: 'VM-SLCEIT',
    body: 'Hey! Rs. 450 paid to Swiggy via slice UPI. UPI Ref: 434555556666. Not you? Contact help.sliceit.com',
    kind: 'debit', amount: 45000, merchant: /^swiggy$/i, ref: '434555556666', bank: 'slice' },
  { name: 'slice card', sender: 'AD-SLICEIT',
    body: 'Rs.1,200.00 spent on your slice card at UBER INDIA on 12 Dec. Available limit Rs.18,800.',
    kind: 'debit', amount: 120000, merchant: /uber india/i, bank: 'slice', date: '2026-12-12T20:15' },

  // ---------- Axis / Kotak / generic ----------
  { name: 'Axis UPI path format', sender: 'VK-AXISBK',
    body: 'INR 320.00 debited\nA/c no. XX1234\n12-12-26, 19:02:11\nUPI/P2M/434577778888/BLINKIT\nNot you? SMS BLOCKUPI Cust ID to 919951860002',
    kind: 'debit', amount: 32000, merchant: /blinkit/i, ref: '434577778888', bank: 'Axis' },
  { name: 'Kotak sent to VPA', sender: 'BZ-KOTAKB',
    body: 'Sent Rs.200.00 from Kotak Bank AC X1234 to chaiwala@ybl on 12-12-26.UPI Ref 434599990000. Not you, https://kotak.com/fraud',
    kind: 'debit', amount: 20000, merchant: /chaiwala/i, ref: '434599990000', bank: 'Kotak' },
  { name: 'Promotional', sender: 'VM-HDFCBK',
    body: 'Get 10% cashback up to Rs.500 on your next spend with HDFC Bank Credit Card. T&C apply.',
    kind: 'ignore' },
  { name: 'Money received via UPI', sender: 'VM-SBIUPI',
    body: 'Dear SBI UPI User, ur A/cX1234 credited by Rs300 on 12Dec26 by (Ref no 434500001111)',
    kind: 'ignore', reason: 'credit' },

  // ---------- app notifications ----------
  { name: 'GPay notification', sender: 'com.google.android.apps.nbu.paisa.user',
    body: 'Payment successful\n₹250 paid to Swiggy',
    kind: 'debit', amount: 25000, merchant: /^swiggy$/i },
  { name: 'PhonePe notification', sender: 'com.phonepe.app',
    body: 'Paid ₹1,050 to Ramesh Kirana\nPaid from SBI ••1234',
    kind: 'debit', amount: 105000, merchant: /ramesh kirana/i },
  { name: 'Payment received notification', sender: 'com.phonepe.app',
    body: 'Received ₹500 from Rahul',
    kind: 'ignore', reason: 'credit' },
];

describe('parser samples', () => {
  for (const s of SAMPLES) {
    it(s.name, () => {
      const r = parseMessage(s.sender, s.body, RECEIVED);
      assert.equal(r.kind, s.kind, `kind (reason: ${r.reason})`);
      if (s.reason) assert.equal(r.reason, s.reason);
      if (s.amount !== undefined) assert.equal(r.amountPaise, s.amount);
      if (s.merchant) assert.match(r.merchant, s.merchant, `merchant was "${r.merchant}"`);
      if (s.ref) assert.equal(r.ref, s.ref);
      if (s.bank) assert.equal(r.bank, s.bank);
      if (s.date) assert.equal(r.occurredAt, s.date);
    });
  }
});

describe('dates across month boundary', () => {
  it('SMS for 31 Dec arriving on 1 Jan stays in December', () => {
    const r = parseMessage('VM-HDFCBK', 'Rs.100.00 debited from a/c **1234 on 31-12-26 to VPA x@ok (UPI Ref No 434500002222)',
      new Date(2027, 0, 1, 0, 10));
    assert.equal(r.occurredAt.slice(0, 7), '2026-12');
  });

  it('"31 Dec" without year received on 1 Jan uses last year', () => {
    const r = parseMessage('AD-SLICEIT', 'Rs.100 spent on your slice card at CAFE on 31 Dec.', new Date(2027, 0, 1, 0, 10));
    assert.equal(r.occurredAt.slice(0, 10), '2026-12-31');
  });
});
