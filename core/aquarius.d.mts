import type { xdr } from '@stellar/stellar-sdk';
import type { ScanRange } from './approvals.mjs';
import type { NetworkConfig, NetworkName, Server } from './network.mjs';
import type { Range } from './range-math.mjs';
import type { Decoded } from './steq-core.mjs';

export { atLeast, matchingAmounts, mostAmounts, shareAmounts, tradeSize } from './pool-math.mjs';
export * from './range-math.mjs';

type Pair = [bigint, bigint];
/** Per token contract. */
type Decimals = ReadonlyMap<string, number>;
type Usd = Record<string, number>;

export interface PoolRef {
  pool: string;
  /** 32 bytes, as hex */
  id: string;
  tokens: [string, string];
}
/** A reward on top of AQUA: units per second for the whole pool, until when in seconds. */
export interface ExtraReward {
  token: string;
  rate: bigint;
  until: number;
}
interface AnyPool extends PoolRef {
  /** hundredths of a percent of every trade */
  feeBps: number;
  /** how much of that the liquidity keeps */
  keepsBps: number;
  reserves: Pair;
  /** pool shares, or all liquidity of a concentrated pool */
  shares: bigint;
  paused: boolean;
  claimPaused: boolean;
  emergency: boolean;
  /** AQUA units per second for the whole pool, and the shares they are split over */
  rewardRate: bigint;
  rewardShares: bigint;
  /** contracts that pay out other tokens, see poolExtras */
  gauges: { token: string; gauge: string }[];
}
/** A pool whose shares are a token of their own. */
export interface SharedPool extends AnyPool {
  kind: 'standard' | 'stable';
  shareToken: string;
}
/** A pool whose liquidity covers price ranges. */
export interface ConcentratedPool extends AnyPool {
  kind: 'concentrated';
  /** the liquidity that covers the price right now */
  active: bigint;
  sqrt: number;
  tick: number;
  spacing: number;
  rewardTokens: string[];
  extras: ExtraReward[];
}
export type PoolState = SharedPool | ConcentratedPool;
/** What a holder has in a pool: shares, or liquidity in price ranges. */
export interface PoolPosition {
  shares: bigint;
  /** the pool keeps a reward account for it */
  rewards: boolean;
  ranges?: { range: Range; liquidity: bigint }[];
}
export interface PoolRewards {
  aqua: bigint;
  extra: { token: string; units: bigint }[];
}
/** What a call to Aquarius is made of; every call uses the parts it needs. */
export interface PoolCall {
  vault: string;
  state: PoolState;
  amounts?: Pair;
  minShares?: bigint;
  shares?: bigint;
  minAmounts?: Pair;
  range?: Range;
  liquidity?: bigint;
  minLiquidity?: bigint;
}
export type PoolAction = 'deposit' | 'withdraw' | 'claim' | 'claimExtra' | 'depositRange' | 'withdrawRange' | 'claimFees';

export declare const AQUARIUS: Record<NetworkName, { router: string; aqua: string }>;
export declare const AQUARIUS_ERRORS: Record<number, string>;
export declare const TRADES_AT_ONCE: number;

/** Which of a pool's tokens is worth a dollar, or null when neither is. */
export declare const dollarSide: (codes: string[]) => 0 | 1 | null;
export declare const worthTheSame: (a: string, b: string) => boolean;
export declare const alive: (pool: Pick<PoolState, 'reserves' | 'shares'>) => boolean;

export declare function findPools(server: Server, cfg: NetworkConfig, listed: Set<string>): Promise<PoolRef[]>;
export declare function readPool(pool: PoolRef, storage: xdr.ScMapEntry[] | null | undefined, router: string, nowSec?: number): PoolState | null;
export declare function readRangeRewards(value: unknown, rewardTokens: string[], nowSec: number): ExtraReward[];
export declare function poolStates(server: Server, cfg: NetworkConfig, pools: PoolRef[]): Promise<PoolState[]>;
/** By pool, only the ones that pay. */
export declare function poolExtras(server: Server, states: PoolState[], nowSec?: number): Promise<Map<string, ExtraReward[]>>;
/** By pool. Pools the holder was never in are left out. */
export declare function poolPositions(server: Server, cfg: NetworkConfig, states: PoolState[], holder: string): Promise<Map<string, PoolPosition>>;
export declare function rangeFees(server: Server, cfg: NetworkConfig, state: ConcentratedPool, holder: string, range: Range): Promise<Pair>;
export declare function poolRewards(server: Server, cfg: NetworkConfig, state: PoolState, holder: string): Promise<PoolRewards>;
export declare function estimateDeposit(server: Server, cfg: NetworkConfig, state: PoolState, amounts: Pair): Promise<bigint>;
export declare function estimateRangeDeposit(server: Server, cfg: NetworkConfig, state: ConcentratedPool, range: Range, amounts: Pair): Promise<{ spent: Pair; liquidity: bigint }>;
export declare function estimateRangeWithdraw(server: Server, cfg: NetworkConfig, state: ConcentratedPool, holder: string, range: Range, liquidity: bigint): Promise<Pair>;

/** What one of a pool's first token is worth in its second. */
export declare function poolPrice(state: PoolState, decimals: Decimals): number;
/** Dollars per token contract. */
export declare function pricesFromPools(states: PoolState[], known: Usd, decimals: Decimals): Usd;
/** Dollars, or null when a price is missing. */
export declare function usdOf(state: PoolState, amounts: readonly (bigint | number)[], usd: Usd, decimals: Decimals): number | null;
/** Percent, or null when it cannot be told. */
export declare function offMarket(state: PoolState, usd: Usd, decimals: Decimals): number | null;
export declare function rewardsPerYear(state: PoolState, valueUsd: number | null, reward: { rate: bigint; usd: number | null | undefined; decimals?: number }): number | null;
export declare function feesPerYear(state: PoolState, valueUsd: number | null, volumeUsd: number, seconds: number): number | null;
export declare function pastLedger(server: Pick<Server, 'getLatestLedger'>, ledger: number): Promise<void>;

/** The calls the vault makes. */
export declare const aquariusCalls: Record<PoolAction, (router: string, call: PoolCall) => xdr.HostFunction>;
/** True only if the simulated calls are exactly the one the user reviewed. */
export declare function isExactly(action: PoolAction, router: string, call: PoolCall, calls: Decoded[]): boolean;

/**
 * Trades by pool: how many, and how much of each token was paid in. `lastLedger` is how far the nodes got.
 * @param sizeOf amounts in smallest units and the token (0 or 1) that was paid in
 */
export declare function poolTrades(
  server: Server,
  states: PoolState[],
  range: ScanRange,
  sizeOf?: (state: PoolState, amounts: Pair, paidIn: 0 | 1) => number,
): Promise<{ byPool: Map<string, { trades: number; paidIn: Pair; size: number }>; lastLedger: number }>;
