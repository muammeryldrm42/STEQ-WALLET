export interface PoolSlot {
  /** when it starts, in seconds */
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  value: number | null;
  trades: number;
}
export interface DepthStep {
  from: number;
  to: number;
  liquidity: number;
}
export const SLOT: number;
export function joinSlots(slots: PoolSlot[], sec: number): PoolSlot[];
export function flipSlots(slots: PoolSlot[]): PoolSlot[];
export function volumeBars(slots: PoolSlot[], sec: number, from: number, to: number): { t: number; volume: number; trades: number }[];
export function depthBars(steps: DepthStep[], from: number, to: number, count: number): DepthStep[];
export function chartNumber(v: number): string;
