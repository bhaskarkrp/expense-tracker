// Split calculation. Pure functions, all in paise.
// Rule: leftover paise from rounding go to "me" (so others are never over-charged);
// if I'm not part of the split, they go to the first person.

export type SplitMode = 'equal' | 'exact' | 'percent';

export interface SplitInput {
  totalPaise: number;
  mode: SplitMode;
  includeMe: boolean;
  personIds: number[];
  /** exact mode: paise per person id (my share = remainder). */
  exact?: Record<number, number>;
  /** percent mode: percent per person id, plus `me`. */
  percent?: Record<number, number>;
  mePercent?: number;
}

export interface SplitResult {
  myShare: number;
  others: { personId: number; amount: number }[];
  error?: string;
}

export function computeSplit(input: SplitInput): SplitResult {
  const { totalPaise, mode, includeMe, personIds } = input;
  if (totalPaise <= 0) return { myShare: 0, others: [], error: 'Enter an amount' };
  if (personIds.length === 0) return { myShare: totalPaise, others: [] };

  if (mode === 'equal') {
    const n = personIds.length + (includeMe ? 1 : 0);
    const base = Math.floor(totalPaise / n);
    const leftover = totalPaise - base * n;
    const others = personIds.map((personId, i) => ({
      personId,
      amount: base + (!includeMe && i === 0 ? leftover : 0),
    }));
    return { myShare: includeMe ? base + leftover : 0, others };
  }

  if (mode === 'exact') {
    const others = personIds.map((personId) => ({
      personId,
      amount: Math.max(0, Math.round(input.exact?.[personId] ?? 0)),
    }));
    const sum = others.reduce((a, o) => a + o.amount, 0);
    const myShare = totalPaise - sum;
    if (myShare < 0) return { myShare, others, error: 'Shares add up to more than the total' };
    if (!includeMe && myShare !== 0) {
      return { myShare, others, error: `Shares must add up to the total (${myShare / 100} left)` };
    }
    return { myShare, others };
  }

  // percent
  const pct = (id: number) => input.percent?.[id] ?? 0;
  const mePct = includeMe ? input.mePercent ?? 0 : 0;
  const totalPct = personIds.reduce((a, id) => a + pct(id), 0) + mePct;
  const others = personIds.map((personId) => ({
    personId,
    amount: Math.floor((totalPaise * pct(personId)) / 100),
  }));
  const sumOthers = others.reduce((a, o) => a + o.amount, 0);
  let myShare = totalPaise - sumOthers;
  if (Math.abs(totalPct - 100) > 0.001) {
    return { myShare, others, error: `Percentages add up to ${round2(totalPct)}%, not 100%` };
  }
  if (!includeMe && myShare > 0 && others.length) {
    others[0].amount += myShare; // rounding leftover
    myShare = 0;
  }
  return { myShare, others };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
