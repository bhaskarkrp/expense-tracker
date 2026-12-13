// Parses Indian bank / card / UPI SMS and payment-app notifications into transactions.
// Pure and dependency-free so it can be unit tested with real samples.

import { toLocalStamp } from './dates.ts';

export type ParseKind = 'debit' | 'ignore';
export type IgnoreReason = 'otp' | 'credit' | 'not_completed' | 'reminder' | 'card_bill' | 'no_amount' | 'not_transaction';
export type Channel = 'upi' | 'card' | 'account' | 'wallet';

export interface ParsedTxn {
  kind: ParseKind;
  reason?: IgnoreReason;
  amountPaise: number;
  merchant: string;
  ref: string | null;
  bank: string | null;
  account: string | null;
  channel: Channel | null;
  /** Local stamp "YYYY-MM-DDTHH:mm". From the message text if present, else the receive time. */
  occurredAt: string;
}

const BANKS: [RegExp, string][] = [
  [/SBI|STATE BANK|YONO/i, 'SBI'],
  [/HDFC|PAYZAPP/i, 'HDFC'],
  [/ICICI/i, 'ICICI'],
  [/AXIS/i, 'Axis'],
  [/KOTAK/i, 'Kotak'],
  [/SLICE|SLCE/i, 'slice'],
  [/IDFC/i, 'IDFC FIRST'],
  [/YES ?B|YESBNK/i, 'Yes Bank'],
  [/INDUS/i, 'IndusInd'],
  [/AMEX|AMERICAN EXPRESS/i, 'Amex'],
  [/ONECARD|ONE CARD/i, 'OneCard'],
  [/BOB|BARODA/i, 'Bank of Baroda'],
  [/PNB|PUNJAB NATIONAL/i, 'PNB'],
  [/CANARA|CANBNK/i, 'Canara'],
  [/FEDERAL|FEDBNK/i, 'Federal'],
  [/\bAU ?BANK|AUBANK/i, 'AU'],
  [/RBL/i, 'RBL'],
  [/UNION BANK|UBOI/i, 'Union Bank'],
  [/PAYTM/i, 'Paytm'],
  [/PHONEPE/i, 'PhonePe'],
  [/GPAY|GOOGLE PAY/i, 'Google Pay'],
  [/JUPITER/i, 'Jupiter'],
  [/FI MONEY|EPIFI/i, 'Fi'],
];

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const RE = {
  otp: /\b(OTP|one[- ]time password|verification code|passcode)\b/i,
  notCompleted: /\b(declined|failed|unsuccessful|could not be|not been processed|reversed|reversal|cancelled|insufficient)\b/i,
  reminder: /\b(will be debited|to be debited|is due|due on|due date|due by|payment due|min(imum)? (amount )?due|requested|request(ed)? money|collect request|mandate|autopay (is )?(set|registered|scheduled)|e-?mandate|bill (is )?generated|statement (is )?generated|upcoming|scheduled)\b/i,
  debit: /\b(debited|spent|sent|paid|withdrawn|withdrawal|purchase|txn of|transaction of|charged|used (at|for)|payment of .{0,30} (made|done|successful)|deducted)\b/i,
  credit: /\b(credited|received|refund(ed)?|cashback|deposited)\b/i,
  cardBill: /(payment (of|towards).{0,40}(credit ?card|card (ending|xx|\*))|towards (your )?.{0,20}credit ?card|credit ?card (bill|payment)|\bcc ?(bill|payment)|BBPS.{0,30}card|card ?bill ?pay)/i,
  amount: /(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)/i,
  amountNoCurrency: /(?:debited|deducted)\s+(?:by|for|with)\s+([\d,]+(?:\.\d{1,2})?)/i,
  ref: /(?:UPI\s*Ref(?:erence)?\.?\s*(?:No\.?|Number)?|Ref(?:erence)?\.?\s*(?:No\.?|Number)?|Refno|RRN|UPI(?:\s*ID)?|Txn\s*(?:ID|No\.?))\s*[:#.-]?\s*(\d{9,16})/i,
  upiPath: /UPI\/(?:P2[MAP]|DR|CR)?\/?(\d{9,16})\/([^/\n]+)/i,
  account: /(?:A\/c|Acct|Account|AC|Card)\s*(?:no\.?)?\s*(?:ending\s*(?:with)?\s*)?[Xx*]*(\d{3,4})\b/i,
};

const MERCHANT_PATTERNS: RegExp[] = [
  /\b(?:paid|sent)\s+(?:Rs\.?|INR|₹)\s*[\d,.]+\s+to\s+(.+?)(?:\n|\s+(?:via|using|on|from|UPI|Ref)\b|[.!]|$)/i, // PhonePe "Paid ₹X to Y"
  /\nTo:? ?([^\n]+)\n/i,                                          // HDFC multi-line "Sent Rs.. \nTo SWIGGY\n"
  /\btrf to\s+(.+?)\s+(?:Ref|Refno|UPI|on\b)/i,                   // SBI "trf to SWIGGY Refno"
  /;\s*(.+?)\s+credited\b/i,                                       // ICICI "...; SWIGGY credited."
  /\bspent .*?\bon \d[\w-]*\s+(?:on|at)\s+(.+?)(?:\.\s|\. Avl|\.$|\s+Avl|\s+Avail|$)/i, // ICICI card "on 12-Dec-26 on AMAZON."
  /\b(?:at|@)\s+(.+?)\s+(?:on\s+\d|on\s+[A-Z][a-z]{2}\b|via\b|using\b|for\b|txn|Avl|Avail|Bal|\.\s|\.$|$)/i,  // card "at AMAZON on"
  /\bpaid to\s+(.+?)(?:\s+(?:via|using|on|from|with|UPI|Ref)\b|[.!]\s|[.!]?$)/i,     // apps "paid to Swiggy"
  /\bsent to\s+(.+?)(?:\s+(?:via|using|on|from|with|UPI|Ref)\b|[.!]\s|[.!]?$)/i,
  /\bto VPA\s+(\S+)/i,
  /\bto\s+([\w.-]+@[\w.-]+)/i,                                    // to someone@okaxis
  /\bInfo:?\s*(.+?)(?:\.\s|\.$|$)/i,
  /\btowards\s+(.+?)(?:\.\s|\.$|\s+on\s|\s+Ref|$)/i,
  /\bto\s+([A-Z][\w&.' -]{2,40}?)\s+(?:on|Ref|UPI)\b/,
];

function parseAmount(text: string): number | null {
  const m = text.match(RE.amount) ?? text.match(RE.amountNoCurrency);
  if (!m) return null;
  const [whole, frac = ''] = m[1].replace(/,/g, '').split('.');
  if (!whole) return null;
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0').slice(0, 2));
  return paise > 0 ? paise : null;
}

export function cleanMerchant(raw: string): string {
  let m = raw.trim();
  // VPA -> readable handle ("swiggy.stores@axb" -> "swiggy.stores")
  if (/^[\w.-]+@[\w.-]+$/.test(m)) m = m.split('@')[0];
  m = m.replace(/\s*\(.*$/, '')                // trailing "(UPI Ref ..."
    .replace(/\b(on|via|using|ref|upi)\b.*$/i, '')
    .replace(/[.,;:!\s-]+$/, '')
    .replace(/^(Mr|Mrs|Ms)\.?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^\d+$/.test(m)) return '';             // just a number, not a name
  return m.slice(0, 40);
}

function extractMerchant(text: string): string {
  const upi = text.match(RE.upiPath);
  if (upi) {
    const m = cleanMerchant(upi[2]);
    if (m) return m;
  }
  for (const re of MERCHANT_PATTERNS) {
    const m = text.match(re);
    if (m?.[1]) {
      const cleaned = cleanMerchant(m[1]);
      if (cleaned && !/^(your|you|a\/c|account|card|the)\b/i.test(cleaned)) return cleaned;
    }
  }
  return '';
}

/** Find a date in the message. Returns [y, m, d] or null. */
export function extractDate(text: string, receivedAt: Date): [number, number, number] | null {
  const fixYear = (y: number) => (y < 100 ? 2000 + y : y);
  const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100;
  let m: RegExpMatchArray | null;

  // 2026-12-12
  if ((m = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/))) {
    const r: [number, number, number] = [+m[1], +m[2], +m[3]];
    if (valid(...r)) return r;
  }
  // 12-Dec-26, 12 Dec 2026, 12Dec26, 12-DEC-2026
  if ((m = text.match(/\b(\d{1,2})[-\s]?([A-Za-z]{3,4})[-\s,]?(\d{2,4})\b/))) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon) {
      const r: [number, number, number] = [fixYear(+m[3]), mon, +m[1]];
      if (valid(...r)) return r;
    }
  }
  // 12/12/26, 12-12-2026, 12.12.26 (Indian order dd/mm/yy)
  if ((m = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/))) {
    const r: [number, number, number] = [fixYear(+m[3]), +m[2], +m[1]];
    if (valid(...r)) return r;
  }
  // "12 Dec" without year
  if ((m = text.match(/\b(\d{1,2})\s?([A-Za-z]{3})\b/))) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (mon) {
      let y = receivedAt.getFullYear();
      if (mon > receivedAt.getMonth() + 1) y -= 1; // "31 Dec" received on 1 Jan
      const r: [number, number, number] = [y, mon, +m[1]];
      if (valid(...r)) return r;
    }
  }
  return null;
}

function occurredAtFrom(text: string, receivedAt: Date): string {
  const d = extractDate(text, receivedAt);
  if (!d) return toLocalStamp(receivedAt);
  const [y, mo, da] = d;
  const sameDay = y === receivedAt.getFullYear() && mo === receivedAt.getMonth() + 1 && da === receivedAt.getDate();
  if (sameDay) return toLocalStamp(receivedAt);
  // Payment happened on an earlier day than the SMS arrived: keep that date.
  const candidate = new Date(y, mo - 1, da, 12, 0);
  if (candidate.getTime() > receivedAt.getTime() + 36 * 3600 * 1000) return toLocalStamp(receivedAt); // bad parse
  const tm = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?::\d{2})?\b/);
  if (tm) candidate.setHours(+tm[1], +tm[2]);
  return toLocalStamp(candidate);
}

function detectBank(sender: string, text: string): string | null {
  for (const [re, name] of BANKS) if (re.test(sender)) return name;
  for (const [re, name] of BANKS) if (re.test(text)) return name;
  return null;
}

function detectChannel(text: string): Channel | null {
  if (/\bUPI\b|VPA|@ok|@ybl|@axl|@paytm|@ibl|@upi/i.test(text)) return 'upi';
  if (/\bcard\b/i.test(text)) return 'card';
  if (/wallet/i.test(text)) return 'wallet';
  if (/a\/c|acct|account/i.test(text)) return 'account';
  return null;
}

/**
 * @param sender SMS sender id (e.g. "VM-SBIUPI") or app package for notifications.
 * @param body   message text (for notifications: "title\ntext").
 */
export function parseMessage(sender: string, body: string, receivedAt: Date): ParsedTxn {
  const text = body.replace(/\r/g, '');
  const amountPaise = parseAmount(text) ?? 0;
  const base: ParsedTxn = {
    kind: 'ignore',
    amountPaise,
    merchant: '',
    ref: text.match(RE.upiPath)?.[1] ?? text.match(RE.ref)?.[1] ?? null,
    bank: detectBank(sender, text),
    account: text.match(RE.account)?.[1] ?? null,
    channel: detectChannel(text),
    occurredAt: occurredAtFrom(text, receivedAt),
  };

  if (RE.otp.test(text)) return { ...base, reason: 'otp' };
  if (!amountPaise) return { ...base, reason: 'no_amount' };
  if (RE.notCompleted.test(text)) return { ...base, reason: 'not_completed' };
  if (RE.reminder.test(text)) return { ...base, reason: 'reminder' };

  const isDebit = RE.debit.test(text);
  if (!isDebit) {
    return { ...base, reason: RE.credit.test(text) ? 'credit' : 'not_transaction' };
  }
  // "Rs X credited to your a/c" with "paid" elsewhere, e.g. "Payment received" — treat as credit.
  if (/\bcredited to (your )?(a\/c|acct|account|card)/i.test(text) && !/\bdebited\b/i.test(text)) {
    return { ...base, reason: 'credit' };
  }

  const merchant = extractMerchant(text);
  if (RE.cardBill.test(text)) return { ...base, merchant, reason: 'card_bill' };

  return { ...base, kind: 'debit', merchant };
}

/** Quick check used to decide whether a message is worth storing at all. */
export function looksFinancial(body: string): boolean {
  return RE.amount.test(body) || RE.amountNoCurrency.test(body);
}

export function ignoreReasonLabel(r?: IgnoreReason): string {
  switch (r) {
    case 'otp': return 'OTP';
    case 'credit': return 'Money received';
    case 'not_completed': return 'Failed or declined';
    case 'reminder': return 'Reminder, not a payment';
    case 'card_bill': return 'Credit card bill payment (already counted as card spends)';
    case 'no_amount': return 'No amount found';
    default: return 'Not a payment';
  }
}
