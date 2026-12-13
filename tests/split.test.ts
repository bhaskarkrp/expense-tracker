/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeSplit } from '../src/lib/split.ts';

const sum = (r: ReturnType<typeof computeSplit>) => r.myShare + r.others.reduce((a, o) => a + o.amount, 0);

describe('equal split', () => {
  it('splits evenly', () => {
    const r = computeSplit({ totalPaise: 90000, mode: 'equal', includeMe: true, personIds: [1, 2] });
    assert.equal(r.myShare, 30000);
    assert.deepEqual(r.others.map((o) => o.amount), [30000, 30000]);
  });

  it('gives leftover paise to me (₹100 / 3)', () => {
    const r = computeSplit({ totalPaise: 10000, mode: 'equal', includeMe: true, personIds: [1, 2] });
    assert.equal(r.myShare, 3334);
    assert.deepEqual(r.others.map((o) => o.amount), [3333, 3333]);
    assert.equal(sum(r), 10000);
  });

  it('when I am not included, leftover goes to the first person', () => {
    const r = computeSplit({ totalPaise: 10000, mode: 'equal', includeMe: false, personIds: [1, 2, 3] });
    assert.equal(r.myShare, 0);
    assert.deepEqual(r.others.map((o) => o.amount), [3334, 3333, 3333]);
  });

  it('no people means the whole amount is mine', () => {
    const r = computeSplit({ totalPaise: 84000, mode: 'equal', includeMe: true, personIds: [] });
    assert.equal(r.myShare, 84000);
    assert.equal(r.others.length, 0);
  });

  it('always sums to the total', () => {
    for (let total = 1; total < 2000; total += 37) {
      for (let n = 1; n <= 6; n++) {
        const ids = Array.from({ length: n }, (_, i) => i + 1);
        assert.equal(sum(computeSplit({ totalPaise: total, mode: 'equal', includeMe: true, personIds: ids })), total);
        assert.equal(sum(computeSplit({ totalPaise: total, mode: 'equal', includeMe: false, personIds: ids })), total);
      }
    }
  });
});

describe('exact split', () => {
  it('my share is the remainder', () => {
    const r = computeSplit({ totalPaise: 100000, mode: 'exact', includeMe: true, personIds: [1, 2], exact: { 1: 25000, 2: 35000 } });
    assert.equal(r.myShare, 40000);
    assert.equal(r.error, undefined);
  });

  it('errors when shares exceed the total', () => {
    const r = computeSplit({ totalPaise: 10000, mode: 'exact', includeMe: true, personIds: [1], exact: { 1: 15000 } });
    assert.ok(r.error);
  });

  it('errors when I am excluded and shares do not cover the total', () => {
    const r = computeSplit({ totalPaise: 10000, mode: 'exact', includeMe: false, personIds: [1], exact: { 1: 9000 } });
    assert.ok(r.error);
  });
});

describe('percent split', () => {
  it('splits by percentage', () => {
    const r = computeSplit({ totalPaise: 100000, mode: 'percent', includeMe: true, personIds: [1, 2], percent: { 1: 30, 2: 20 }, mePercent: 50 });
    assert.equal(r.myShare, 50000);
    assert.deepEqual(r.others.map((o) => o.amount), [30000, 20000]);
  });

  it('rounding leftover goes to me', () => {
    const r = computeSplit({ totalPaise: 10001, mode: 'percent', includeMe: true, personIds: [1], percent: { 1: 50 }, mePercent: 50 });
    assert.equal(r.others[0].amount, 5000);
    assert.equal(r.myShare, 5001);
  });

  it('errors when percentages do not add to 100', () => {
    const r = computeSplit({ totalPaise: 10000, mode: 'percent', includeMe: true, personIds: [1], percent: { 1: 30 }, mePercent: 30 });
    assert.match(r.error ?? '', /60%/);
  });

  it('without me, others cover everything', () => {
    const r = computeSplit({ totalPaise: 10001, mode: 'percent', includeMe: false, personIds: [1, 2], percent: { 1: 50, 2: 50 } });
    assert.equal(r.myShare, 0);
    assert.equal(sum(r), 10001);
  });
});
