import type { Server } from './network.mjs';

/** A courier account as the ledger has it. */
export interface CourierEntry {
  /** its courier number */
  index: number;
  address: string;
  /** stroops */
  balance: bigint;
  subEntries: number;
  /** the ledger that created it */
  createdIn: number;
  /** the ledger of the last transaction it sent, 0 if it never sent one */
  lastSentIn: number;
}
export declare const COURIER_WINDOW: number;
export declare const COURIER_LEAVES_STROOPS: bigint;
export declare const COURIER_WORTH_STROOPS: bigint;
export declare function readCouriers(server: Server, addresses: string[], first?: number): Promise<CourierEntry[]>;
export declare function spareXlm(courier: Pick<CourierEntry, 'balance' | 'subEntries'>): bigint;
export declare function rotatedTo(a: CourierEntry, b: CourierEntry): boolean;
export declare function latestCourier(couriers: CourierEntry[], current: number, established?: boolean): number;
