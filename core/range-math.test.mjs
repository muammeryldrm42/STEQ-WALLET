import { describe, expect, it } from 'vitest';
import * as rm from './range-math.mjs';

const DEC = [7, 7];
let seed = 11n;
const next = (max) => Number(((seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n) % BigInt(max)) + 1n);
const sqrtAt = (tick) => Math.sqrt(1.0001 ** tick);

describe('prices and ranges', () => {
  it('reads prices in whole tokens, whatever their decimals', () => {
    expect(rm.sqrtOf(2n ** 97n)).toBe(2);
    expect(rm.priceNow({ sqrt: 2 }, DEC)).toBe(4);
    expect(rm.priceNow({ sqrt: 2 }, [7, 6])).toBe(40);
    expect(rm.priceAt(0, DEC)).toBe(1);
    expect(rm.priceAt(6932, DEC)).toBeCloseTo(2, 3);
  });

  it('widens a range to the steps the pool allows, never narrows it', () => {
    for (const spacing of [20, 60, 200]) {
      for (let i = 0; i < 500; i++) {
        const min = next(1_000_000) / 1_000;
        const max = min * (1 + next(5_000) / 1_000);
        const [lower, upper] = rm.rangeOf(min, max, spacing, DEC);
        expect(Math.abs(lower % spacing) + Math.abs(upper % spacing)).toBe(0);
        expect(rm.priceAt(lower, DEC)).toBeLessThanOrEqual(min * (1 + 1e-6));
        expect(rm.priceAt(upper, DEC)).toBeGreaterThanOrEqual(max * (1 - 1e-6));
        // the prices of a range give the same range again, so that typing over a preset does not shift it
        expect(rm.rangeOf(rm.priceAt(lower, DEC), rm.priceAt(upper, DEC), spacing, DEC)).toEqual([lower, upper]);
      }
    }
  });

  it('knows the full range and refuses what is no range', () => {
    expect(rm.fullRange(60)).toEqual([-887_220, 887_220]);
    expect(rm.isFullRange([-887_220, 887_220], 60)).toBe(true);
    expect(rm.isFullRange([-887_160, 887_220], 60)).toBe(false);
    expect(rm.rangeOf(1e-60, 1e60, 60, DEC)).toEqual([-887_220, 887_220]);
    for (const [min, max] of [[0, 1], [-1, 1], [2, 1], [1, 1], [NaN, 1], [1, NaN], [1, Infinity]]) expect(rm.rangeOf(min, max, 60, DEC)).toBeNull();
  });

  it('counts the lower end as inside and the upper end as outside', () => {
    expect([-61, -60, 0, 59, 60].map((t) => rm.inRange(t, [-60, 60]))).toEqual([false, true, true, true, false]);
  });
});

describe('amounts in a range', () => {
  const range = [-1200, 1800];

  it('takes one token only when the price is outside', () => {
    expect(rm.rangeAmounts(1e9, sqrtAt(-2000), range)[1]).toBe(0);
    expect(rm.rangeAmounts(1e9, sqrtAt(2000), range)[0]).toBe(0);
    expect(rm.matchingInRange({ sqrt: sqrtAt(-2000) }, range, 0, 5n)).toEqual([5n, 0n]);
    expect(rm.matchingInRange({ sqrt: sqrtAt(-2000) }, range, 1, 5n)).toBeNull();
    expect(rm.matchingInRange({ sqrt: sqrtAt(2000) }, range, 1, 5n)).toEqual([0n, 5n]);
    expect(rm.mostInRange({ sqrt: sqrtAt(-2000) }, range, [7n, 9n])).toEqual([7n, 0n]);
    expect(rm.mostInRange({ sqrt: sqrtAt(2000) }, range, [7n, 9n])).toEqual([0n, 9n]);
  });

  it('turns liquidity into amounts and back', () => {
    for (const tick of [-1100, -3, 0, 700, 1799]) {
      const amounts = rm.rangeAmounts(1e12, sqrtAt(tick), range);
      expect(rm.rangeLiquidity(amounts, sqrtAt(tick), range) / 1e12).toBeCloseTo(1, 9);
    }
  });

  it('never asks for more than the balances hold, and uses one of them up', () => {
    for (let i = 0; i < 3_000; i++) {
      const lower = -next(400) * 60;
      const wide = [lower, lower + next(800) * 60];
      const balances = [BigInt(next(10n ** 14n)), BigInt(next(10n ** 14n))];
      const most = rm.mostInRange({ sqrt: sqrtAt(next(30_000) - 15_000) }, wide, balances);
      expect(most[0] <= balances[0] && most[1] <= balances[1]).toBe(true);
      expect(most[0] === balances[0] || most[1] === balances[1]).toBe(true);
    }
  });
});

describe('limits for a moving price', () => {
  it('accepts a move of the price within the limit', () => {
    for (let i = 0; i < 1_000; i++) {
      const lower = -next(200) * 60;
      const range = [lower, next(200) * 60];
      const sqrt = sqrtAt(lower + next(range[1] - lower) - 1);
      const amounts = rm.matchingInRange({ sqrt }, range, 0, BigInt(next(10n ** 12n)) + 10n ** 9n);
      const now = rm.rangeLiquidity(amounts, sqrt, range);
      if (amounts[1] === 0n) continue; // exactly at the lower end: one token only, and once the price moves in it fits nowhere
      const least = Number(rm.leastLiquidity(BigInt(Math.floor(now)), amounts, sqrt, range, 100));
      const outs = rm.leastAmounts(BigInt(Math.floor(now)), sqrt, range, 100).map(Number);
      for (const move of [0.991, 1, 1.009]) {
        const s = sqrt * Math.sqrt(move);
        expect(rm.rangeLiquidity(amounts, s, range)).toBeGreaterThanOrEqual(least);
        rm.rangeAmounts(now, s, range).forEach((x, k) => expect(x + 1).toBeGreaterThanOrEqual(outs[k]));
      }
      expect(least).toBeGreaterThan(0);
    }
  });

  it('protects each token against the direction that costs it', () => {
    const range = [-1200, 1200];
    const [first, second] = rm.leastAmounts(10n ** 12n, 1, range, 100).map(Number);
    const at = (move) => rm.rangeAmounts(1e12, Math.sqrt(move), range);
    expect(at(1.02)[0]).toBeLessThan(first);
    expect(at(0.98)[1]).toBeLessThan(second);
    // out of range there is only one token to protect
    expect(rm.leastAmounts(10n ** 12n, sqrtAt(-2400), range, 50)[1]).toBe(0n);
  });
});
