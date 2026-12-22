type Pair = [bigint, bigint];
export function matchingAmounts(pool: { reserves: Pair }, index: number, units: bigint): Pair;
export function mostAmounts(pool: { reserves: Pair }, balances: Pair): Pair;
export function shareAmounts(pool: { reserves: Pair; shares: bigint }, part: bigint): Pair;
export function atLeast(value: bigint, bps: number): bigint;
export function tradeSize(best: number, other: number): number;
