// Candles (open, high, low, close) from a launchpad token's price after every trade.

/** Candle sizes the chart offers, in seconds. */
export const CANDLE_INTERVALS = [
  { sec: 60, label: '1m' },
  { sec: 300, label: '5m' },
  { sec: 900, label: '15m' },
  { sec: 3600, label: '1h' },
  { sec: 14400, label: '4h' },
  { sec: 21600, label: '6h' },
  { sec: 86400, label: '1D' },
];

/** The most candle slots the chart draws; a smaller interval than this allows is not offered. */
export const MAX_CANDLE_SLOTS = 1500;

/** How many candle slots `points` span at `sec` seconds each. */
export function candleSlots(points, sec) {
  if (points.length === 0) return 0;
  const first = Math.floor(points[0].t / sec);
  const last = Math.floor(points[points.length - 1].t / sec);
  return last - first + 1;
}

/** The smallest interval that keeps the chart at about `target` candles or fewer. */
export function autoInterval(points, target = 120) {
  for (const i of CANDLE_INTERVALS) if (candleSlots(points, i.sec) <= target) return i.sec;
  return CANDLE_INTERVALS[CANDLE_INTERVALS.length - 1].sec;
}

/**
 * Groups `points` ({ t: seconds, price }, oldest first, each the price after a trade) into
 * candles of `sec` seconds. A candle opens at the price it inherits from the one before, so the
 * candles join up; a slot with no trades has no candle.
 */
export function buildCandles(points, sec) {
  const out = [];
  let prev = null;
  for (const p of points) {
    const t = Math.floor(p.t / sec) * sec;
    let c = out[out.length - 1];
    if (!c || c.t !== t) {
      const open = prev ?? p.price;
      c = { t, open, high: open, low: open, close: open, trades: 0 };
      out.push(c);
    }
    c.close = p.price;
    if (p.price > c.high) c.high = p.price;
    if (p.price < c.low) c.low = p.price;
    c.trades += 1;
    prev = p.price;
  }
  return out;
}
