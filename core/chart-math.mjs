// The pure math behind the charts of a liquidity pool: grouping what core/pool-history.mjs read from the ledger.
// Kept apart from it so that the page does not carry the Stellar SDK for it.

/** The smallest piece of time the charts know, in seconds. */
export const SLOT = 300;

/** The slots joined into longer ones of `sec` seconds. */
export function joinSlots(slots, sec) {
  const out = [];
  for (const s of slots) {
    const t = Math.floor(s.t / sec) * sec;
    const last = out[out.length - 1];
    if (last?.t !== t) out.push({ ...s, t });
    else Object.assign(last, { high: Math.max(last.high, s.high), low: Math.min(last.low, s.low), close: s.close, volume: last.volume + s.volume, value: s.value ?? last.value, trades: last.trades + s.trades });
  }
  return out;
}

/** The same prices the other way round: what one of the second token is worth in the first. */
export const flipSlots = (slots) => slots.map((s) => ({ ...s, open: 1 / s.open, high: 1 / s.low, low: 1 / s.high, close: 1 / s.close }));

/** What was traded per `sec` seconds, with a zero where nothing was, for the time from `from` to `to`. */
export function volumeBars(slots, sec, from, to) {
  const joined = new Map(joinSlots(slots, sec).map((s) => [s.t, s]));
  const bars = [];
  for (let t = Math.ceil(from / sec) * sec; t <= to; t += sec) bars.push({ t, volume: joined.get(t)?.volume ?? 0, trades: joined.get(t)?.trades ?? 0 });
  return bars;
}

/**
 * The part of the depth between two ticks as `count` equal pieces, each with its average liquidity.
 * @param {{ from: number, to: number, liquidity: number }[]} steps
 */
export function depthBars(steps, from, to, count) {
  const width = (to - from) / count;
  const bars = Array.from({ length: count }, (_, i) => ({ from: from + i * width, to: from + (i + 1) * width, liquidity: 0 }));
  for (const s of steps) {
    const first = Math.max(0, Math.floor((s.from - from) / width));
    for (let i = first; i < count && bars[i].from < s.to; i++) {
      const covered = Math.min(bars[i].to, s.to) - Math.max(bars[i].from, s.from);
      if (covered > 0) bars[i].liquidity += (s.liquidity * covered) / width;
    }
  }
  return bars;
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
/** A number for a chart: compact for big ones, and 0.0₅1234 (five zeros after the point) for tiny prices. */
export function chartNumber(v) {
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  if (a >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 0.001) return v.toPrecision(4).replace(/0+$/, '');
  const [digits, exponent] = a.toExponential(3).split('e-');
  const zeros = String(Number(exponent) - 1).replace(/\d/g, (d) => SUB[Number(d)]);
  return `${v < 0 ? '-' : ''}0.0${zeros}${digits.replace('.', '').replace(/0+$/, '')}`;
}
