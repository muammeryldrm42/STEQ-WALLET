// Arithmetic of a concentrated liquidity pool. No network and no SDK, so the pages use it too.
//
// A deposit in such a pool works between two prices only. Prices here are "how much of the second token one unit
// of the first is worth". The pool counts them in ticks: price = 1.0001 ^ tick, in the tokens' smallest units, and
// a range starts and ends on a multiple of the pool's tick spacing. Liquidity (L) is what the pool shares fees by.
//
// These are the pool's own formulas in floating point: good for what a page shows and for limits. What a deposit or
// a withdrawal really moves is always asked from the pool itself.

const BASE = 1.0001;
const MAX_TICK = 887_272;
/** Rounding noise of prices that were made from ticks. */
const EPS = 1e-6;

const scale = ([first, second]) => 10 ** (first - second);
const sqrtAt = (tick) => BASE ** (tick / 2);
/** The square root of the price as the pool stores it (Q64.96), as a plain number. */
export const sqrtOf = (x96) => Number(x96) / 2 ** 96;
/** The price at a tick, in whole tokens. `decimals` are those of the two tokens. */
export const priceAt = (tick, decimals) => BASE ** tick * scale(decimals);
/** The price now, in whole tokens. */
export const priceNow = ({ sqrt }, decimals) => sqrt * sqrt * scale(decimals);

/** The widest range: it works at every price, like an ordinary pool. */
export function fullRange(spacing) {
  const t = Math.floor(MAX_TICK / spacing) * spacing;
  return [-t, t];
}
export const isFullRange = ([lower, upper], spacing) => lower <= fullRange(spacing)[0] && upper >= fullRange(spacing)[1];

/** The range of ticks that covers these two prices, or null when they are no range. */
export function rangeOf(min, max, spacing, decimals) {
  if (!(min > 0) || !(max > min) || !Number.isFinite(max)) return null;
  const tick = (price) => Math.log(price / scale(decimals)) / Math.log(BASE) / spacing;
  const [lowest, highest] = fullRange(spacing);
  const lower = Math.max(lowest, Math.floor(tick(min) + EPS) * spacing);
  const upper = Math.min(highest, Math.ceil(tick(max) - EPS) * spacing);
  return lower < upper ? [lower, upper] : null;
}

/** Is the price inside? The upper end itself is outside. */
export const inRange = (tick, [lower, upper]) => lower <= tick && tick < upper;

/** What `liquidity` in a range consists of at a price: only the first token below it, only the second above it. */
export function rangeAmounts(liquidity, sqrt, [lower, upper]) {
  const [a, b] = [sqrtAt(lower), sqrtAt(upper)];
  const s = Math.min(Math.max(sqrt, a), b);
  return [(liquidity * (b - s)) / (s * b), liquidity * (s - a)];
}

/** The liquidity these amounts give in a range: the scarcer token decides. */
export function rangeLiquidity(amounts, sqrt, [lower, upper]) {
  const [a, b] = [sqrtAt(lower), sqrtAt(upper)];
  const s = Math.min(Math.max(sqrt, a), b);
  const first = s < b ? (Number(amounts[0]) * s * b) / (b - s) : Infinity;
  const second = s > a ? Number(amounts[1]) / (s - a) : Infinity;
  return Math.min(first, second);
}

/** What goes with `units` of one token in a range: [first, second], or null when the range does not take that token now. */
export function matchingInRange({ sqrt }, range, index, units) {
  const one = rangeAmounts(1, sqrt, range);
  if (!(one[index] > 0)) return null;
  const other = BigInt(Math.ceil((Number(units) / one[index]) * one[1 - index]));
  return index === 0 ? [units, other] : [other, units];
}

/** The most that fits into a range with these balances: [first, second]. */
export function mostInRange(pool, range, balances) {
  const all = matchingInRange(pool, range, 0, balances[0]);
  if (all && all[1] <= balances[1]) return all;
  const by = matchingInRange(pool, range, 1, balances[1]);
  if (!by) return [balances[0], 0n];
  return [by[0] > balances[0] ? balances[0] : by[0], balances[1]];
}

// ---------- limits: how far the price may move before a call fails ----------

const band = (sqrt, bps) => [sqrt * Math.sqrt(1 - bps / 10_000), sqrt * Math.sqrt(1 + bps / 10_000)];
/** Rounded down, and a hair less: the pool rounds in its own favour. */
const under = (x) => BigInt(Math.max(0, Math.floor(x * (1 - 1e-9)) - 1));

/** The least liquidity to accept for a deposit that gives `expected` now, if the price may move by `bps`. */
export function leastLiquidity(expected, amounts, sqrt, range, bps) {
  const now = rangeLiquidity(amounts, sqrt, range);
  const worst = Math.min(...band(sqrt, bps).map((s) => rangeLiquidity(amounts, s, range)));
  const least = now > 0 ? under(Number(expected) * Math.min(1, worst / now)) : 0n;
  return least > 0n ? least : 1n;
}

/** The least of each token to accept for `liquidity`, if the price may move by `bps`. */
export function leastAmounts(liquidity, sqrt, range, bps) {
  const [down, up] = band(sqrt, bps);
  // a higher price leaves less of the first token, a lower one less of the second
  return [under(rangeAmounts(Number(liquidity), up, range)[0]), under(rangeAmounts(Number(liquidity), down, range)[1])];
}
