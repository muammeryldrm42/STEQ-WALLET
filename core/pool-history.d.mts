import type { DepthStep, PoolSlot } from './chart-math.mjs';
import type { ScanRange } from './approvals.mjs';
import type { ConcentratedPool, PoolState } from './aquarius.mjs';
import type { Server } from './network.mjs';

export * from './chart-math.mjs';

/** Something that happened in a pool, amounts in smallest units. */
export interface Moment {
  ledger: number;
  /** seconds */
  t: number;
  /** a trade: how much of each token changed hands, and which one was paid in */
  paid?: [number, number];
  from?: number;
  /** what the pool held afterwards */
  reserves?: [number, number];
  /** the price of a concentrated pool afterwards */
  sqrt?: number;
}
/** `anchor` is the token (0 or 1) whose own worth is known, `rate` what one of it was worth at a time (in seconds). */
export interface Measure {
  anchor: 0 | 1;
  rate: number | ((t: number) => number);
}
/** The parts of a pool's state its history needs. */
export type PoolShape = Pick<PoolState, 'pool' | 'kind' | 'tokens' | 'feeBps'>;

export declare function poolMoments(server: Server, state: PoolShape, range: ScanRange): Promise<{ moments: Moment[]; lastLedger: number; complete: boolean }>;
export declare function poolSlots(moments: Moment[], state: PoolShape, decimals: readonly [number, number], measure: Measure): PoolSlot[];
/** @param second the token is the pool's second one @param rate what the other one is worth */
export declare function rateFrom(slots: PoolSlot[], second: boolean, rate: number): (t: number) => number;
export declare function poolDepth(server: Server, pool: Pick<ConcentratedPool, 'pool' | 'spacing'>): Promise<DepthStep[]>;
