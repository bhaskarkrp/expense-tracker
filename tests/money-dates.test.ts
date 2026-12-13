/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { currentMonthKey, fromLocalStamp, monthKey, shiftMonth, toLocalStamp } from '../src/lib/dates.ts';
import { formatPaise, paiseToInput, parseRupeesToPaise } from '../src/lib/money.ts';

describe('money', () => {
  it('parses rupee input', () => {
    assert.equal(parseRupeesToPaise('840'), 84000);
    assert.equal(parseRupeesToPaise('1,234.5'), 123450);
    assert.equal(parseRupeesToPaise('₹ 99.99'), 9999);
    assert.equal(parseRupeesToPaise('Rs.250'), 25000);
    assert.equal(parseRupeesToPaise('12.345'), null);
    assert.equal(parseRupeesToPaise('abc'), null);
    assert.equal(parseRupeesToPaise(''), null);
  });

  it('formats with Indian grouping', () => {
    assert.equal(formatPaise(123456789), '₹12,34,567.89');
    assert.equal(formatPaise(84000), '₹840');
    assert.equal(formatPaise(100000, { showPaise: true }), '₹1,000.00');
    assert.equal(formatPaise(-5050), '-₹50.50');
    assert.equal(formatPaise(0), '₹0');
  });

  it('round-trips input', () => {
    assert.equal(paiseToInput(84050), '840.50');
    assert.equal(paiseToInput(84000), '840');
    assert.equal(paiseToInput(5), '0.05');
  });
});

describe('dates', () => {
  it('keeps 31 Dec 11:59 pm in December', () => {
    const stamp = toLocalStamp(new Date(2026, 11, 31, 23, 59));
    assert.equal(stamp, '2026-12-31T23:59');
    assert.equal(monthKey(stamp), '2026-12');
  });

  it('round-trips local stamps', () => {
    const d = new Date(2027, 0, 1, 0, 5);
    assert.equal(fromLocalStamp(toLocalStamp(d)).getTime(), d.getTime());
  });

  it('shifts months across years', () => {
    assert.equal(shiftMonth('2026-12', 1), '2027-01');
    assert.equal(shiftMonth('2026-01', -1), '2025-12');
    assert.equal(currentMonthKey(new Date(2026, 4, 15)), '2026-05');
  });
});
