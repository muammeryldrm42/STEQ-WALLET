export interface PricePoint { t: number; price: number }
export interface Candle { t: number; open: number; high: number; low: number; close: number; trades: number }
export declare const CANDLE_INTERVALS: { sec: number; label: string }[];
export declare const MAX_CANDLE_SLOTS: number;
export declare function candleSlots(points: PricePoint[], sec: number): number;
export declare function autoInterval(points: PricePoint[], target?: number): number;
export declare function buildCandles(points: PricePoint[], sec: number): Candle[];
