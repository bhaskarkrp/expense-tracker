// All amounts are stored as integer paise to avoid floating-point errors.

/** Parse user input like "1,234.5" or "₹ 840" into paise. Returns null if invalid. */
export function parseRupeesToPaise(input: string): number | null {
  const cleaned = input.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** Format paise as Indian rupees, e.g. 123456789 -> "₹12,34,567.89". */
export function formatPaise(paise: number, opts: { showPaise?: boolean } = {}): string {
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const showPaise = opts.showPaise ?? p !== 0;
  const s = String(rupees);
  // Indian grouping: last 3 digits, then groups of 2.
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
  return `${negative ? '-' : ''}₹${grouped}${showPaise ? '.' + String(p).padStart(2, '0') : ''}`;
}

/** Paise -> plain editable string, e.g. 84050 -> "840.50", 84000 -> "840". */
export function paiseToInput(paise: number): string {
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  return p === 0 ? String(r) : `${r}.${String(p).padStart(2, '0')}`;
}
