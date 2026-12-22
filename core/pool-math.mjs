// Arithmetic of a two-token liquidity pool, in whole units. No network and no SDK, so the pages use it too.
//
// `reserves` is what the pool holds of its two tokens, `shares` how many pool shares exist.

const ceilDiv = (a, b) => (a + b - 1n) / b;

/** What goes with `units` of one token at the pool's ratio: [first, second]. */
export function matchingAmounts({ reserves }, index, units) {
  const other = reserves[index] > 0n ? ceilDiv(units * reserves[1 - index], reserves[index]) : 0n;
  return index === 0 ? [units, other] : [other, units];
}

/** The most that can be added at the pool's ratio with these balances: [first, second]. */
export function mostAmounts(pool, balances) {
  const all = matchingAmounts(pool, 0, balances[0]);
  if (all[1] <= balances[1]) return all;
  // the second token is the scarce one; rounding up may ask for one unit too many of the first
  const by = matchingAmounts(pool, 1, balances[1]);
  return [by[0] > balances[0] ? balances[0] : by[0], balances[1]];
}

/** What `part` of the pool's shares is worth in its two tokens. */
export const shareAmounts = ({ reserves, shares }, part) => reserves.map((r) => (shares > 0n ? (r * part) / shares : 0n));

/** `value` less the slippage, in hundredths of a percent. */
export const atLeast = (value, bps) => (value * (10_000n - BigInt(bps))) / 10_000n;

/**
 * How large a trade was, from what its two sides were worth: the side whose worth is known best, unless the other
 * one was worth less than half of it. Pushing the price of a small pool far away and back in one transaction looks
 * like a large trade on one side only.
 */
export const tradeSize = (best, other) => (other < best / 2 ? other : best);
