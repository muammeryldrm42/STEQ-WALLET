import { describe, it, expect } from 'vitest';
import { buildCandles, autoInterval, candleSlots, CANDLE_INTERVALS } from './candles.mjs';

describe('candles', () => {
  it('groups trades by interval, each candle opening where the last one closed', () => {
    const pts = [
      { t: 0, price: 10 },
      { t: 30, price: 12 },
      { t: 50, price: 9 },
      { t: 70, price: 11 },
      { t: 200, price: 8 },
    ];
    expect(buildCandles(pts, 60)).toEqual([
      { t: 0, open: 10, high: 12, low: 9, close: 9, trades: 3 },
      { t: 60, open: 9, high: 11, low: 9, close: 11, trades: 1 },
      { t: 180, open: 11, high: 11, low: 8, close: 8, trades: 1 },
    ]);
  });

  it('keeps every price inside its candle and joins the candles up', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let t = 1_700_000_000;
    const pts = Array.from({ length: 400 }, () => ({ t: (t += Math.floor(rnd() * 900)), price: 1 + rnd() * 5 }));
    for (const { sec } of CANDLE_INTERVALS) {
      const cs = buildCandles(pts, sec);
      expect(cs.reduce((n, c) => n + c.trades, 0)).toBe(pts.length);
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
        expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
        expect(c.t % sec).toBe(0);
        if (i > 0) expect(c.open).toBe(cs[i - 1].close);
      }
      expect(cs[cs.length - 1].close).toBe(pts[pts.length - 1].price);
    }
  });

  it('picks the smallest interval that keeps about 120 candles', () => {
    const pts = (span) => [{ t: 0, price: 1 }, { t: span, price: 2 }];
    expect(autoInterval(pts(30 * 60))).toBe(60);
    expect(autoInterval(pts(3 * 3600))).toBe(300);
    expect(autoInterval(pts(12 * 86400))).toBe(14400);
    expect(autoInterval(pts(25 * 86400))).toBe(21600);
    expect(autoInterval(pts(2 * 86400))).toBe(3600);
    expect(autoInterval(pts(100 * 86400))).toBe(86400);
    expect(candleSlots(pts(3599), 3600)).toBe(1);
    expect(buildCandles([], 60)).toEqual([]);
  });
});
