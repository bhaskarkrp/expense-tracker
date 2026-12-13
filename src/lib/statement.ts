// Bank / credit-card statement import (CSV). Pure functions.

import { cleanMerchant, extractDate } from './parser.ts';

export interface StatementRow {
  occurredAt: string; // "YYYY-MM-DDT12:00"
  amountPaise: number;
  description: string;
  merchant: string;
  ref: string | null;
}

export interface StatementParseResult {
  rows: StatementRow[];
  creditsSkipped: number;
  unreadable: number;
  error?: string;
}

/** Minimal CSV parser: quotes, escaped quotes, and comma / semicolon / tab delimiters. */
export function parseCsv(text: string): string[][] {
  const firstLines = text.split(/\r?\n/).slice(0, 30).join('\n');
  const delim = [',', ';', '\t'].map((d) => ({ d, n: firstLines.split(d).length })).sort((a, b) => b.n - a.n)[0].d;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}

const H = {
  date: /date/i,
  txnDate: /(tran|txn|transaction)\s*date|^date$/i,
  desc: /narration|description|particulars|details|remarks|merchant/i,
  debit: /withdrawal|debit|\bdr\b|paid out|money out/i,
  credit: /deposit|credit|\bcr\b|paid in|money in/i,
  amount: /amount|amt/i,
  type: /^(type|dr\s*\/\s*cr|cr\s*\/\s*dr|debit\s*\/\s*credit|txn type|transaction type)$/i,
  ref: /ref|cheque|chq/i,
};

function toPaise(s: string): number | null {
  const cleaned = s.replace(/[₹,\s]|INR|Rs\.?/gi, '').replace(/(cr|dr)$/i, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Math.round(Math.abs(Number(cleaned)) * 100);
}

export function merchantFromNarration(desc: string): string {
  // "UPI/434512345678/SWIGGY/swiggy@axb/..." or "UPI-SWIGGY-swiggy@axb-..." or "POS 1234 AMAZON IN"
  const upi = desc.match(/UPI[/-](?:(?:P2[MAP]|DR|CR)[/-])?(?:\d{9,16}[/-])?([A-Za-z][^/@\-]{1,40})/i);
  if (upi) {
    const m = cleanMerchant(upi[1]);
    if (m) return m;
  }
  const pos = desc.match(/(?:POS|ECOM|PUR)\s*(?:\d+\s*)?(?:XX\d+\s*)?(.+)/i);
  if (pos) return cleanMerchant(pos[1]);
  return cleanMerchant(desc.replace(/\s+/g, ' ')).slice(0, 40);
}

export function parseStatementCsv(text: string, today = new Date()): StatementParseResult {
  const rows = parseCsv(text);
  const headerIdx = rows.findIndex((r) =>
    r.some((c) => H.date.test(c)) && r.some((c) => H.debit.test(c) || H.amount.test(c)));
  if (headerIdx < 0) {
    return { rows: [], creditsSkipped: 0, unreadable: 0, error: "Couldn't find the header row (Date, Description, Debit/Withdrawal or Amount)." };
  }
  const header = rows[headerIdx];
  const find = (re: RegExp, not?: RegExp) => header.findIndex((c) => re.test(c) && !(not && not.test(c)));
  const iDate = find(H.txnDate) >= 0 ? find(H.txnDate) : find(H.date);
  const iDesc = find(H.desc);
  const iType = find(H.type);
  const iDebit = iType >= 0 ? -1 : find(H.debit, H.credit);
  const iCredit = iType >= 0 ? -1 : find(H.credit, H.debit);
  const iAmount = find(H.amount, /balance|limit/i);
  const iRef = find(H.ref);

  const out: StatementRow[] = [];
  let creditsSkipped = 0;
  let unreadable = 0;

  for (const r of rows.slice(headerIdx + 1)) {
    const dateCell = r[iDate] ?? '';
    const d = extractDate(dateCell, today);
    if (!d) { if (r.length >= header.length - 1 && dateCell) unreadable++; continue; }

    let amount: number | null = null;
    let isDebit = false;
    if (iDebit >= 0 && toPaise(r[iDebit] ?? '')) {
      amount = toPaise(r[iDebit]); isDebit = true;
    } else if (iCredit >= 0 && toPaise(r[iCredit] ?? '')) {
      amount = toPaise(r[iCredit]); isDebit = false;
    } else if (iAmount >= 0) {
      const raw = r[iAmount] ?? '';
      amount = toPaise(raw);
      const type = iType >= 0 ? (r[iType] ?? '') : '';
      isDebit = /^(dr|d|debit)$/i.test(type.trim()) || /dr$/i.test(raw.trim()) || (/^-/.test(raw.trim()) && !/^(cr|credit)$/i.test(type.trim()));
      if (iType < 0 && !/dr$|cr$|^-/i.test(raw.trim())) isDebit = true; // card statements: plain amounts are spends
    }
    if (!amount) { unreadable++; continue; }
    if (!isDebit) { creditsSkipped++; continue; }

    const description = (iDesc >= 0 ? r[iDesc] : '') ?? '';
    const [y, m, day] = d;
    out.push({
      occurredAt: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}T12:00`,
      amountPaise: amount,
      description,
      merchant: merchantFromNarration(description),
      ref: (iRef >= 0 ? r[iRef]?.match(/\d{9,16}/)?.[0] : null) ?? description.match(/\b\d{12}\b/)?.[0] ?? null,
    });
  }
  return { rows: out, creditsSkipped, unreadable };
}
