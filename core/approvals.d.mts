import type { xdr } from '@stellar/stellar-sdk';
import type { NetworkConfig, Server } from './network.mjs';
import type { Decoded, ExpectedCall } from './steq-core.mjs';

export type PermissionKind = 'token' | 'nft' | 'nftAll';

/** Someone may take something out of the vault later, without another signature. */
export interface Permission {
  kind: PermissionKind;
  contract: string;
  spender: string;
  /** tokens only */
  amount?: bigint;
  unlimited?: boolean;
  /** a single NFT only */
  tokenId?: number;
  /** the last ledger it works in */
  until: number;
  /** this takes a permission back */
  revoke: boolean;
}
/** What names a permission: enough to ask for it or to take it back. */
export type PermissionRef = Pick<Permission, 'kind' | 'contract' | 'spender' | 'tokenId'>;

/** A permission found in a contract's events. */
export type FoundPermission = Omit<Permission, 'revoke' | 'unlimited'> & { at: number; hash: string };

export interface ScanRange {
  startLedger: number;
  endLedger: number;
}

export declare function untilText(ledger: number, latest: number): string;
export declare function findApprovals(calls: Decoded[] | null | undefined): Permission[];
/** `lastLedger` and `complete`: see scanEvents in wallet.mjs. */
export declare function approvalEvents(server: Server, owner: string, range: ScanRange): Promise<{ found: FoundPermission[]; lastLedger: number; complete: boolean }>;
export declare function openPermissions<T extends PermissionRef & { until: number; amount?: bigint | string }>(list: T[], latest: number): T[];
/** The amount, 1n for an NFT, 0n when it is gone, null when the contract does not answer. */
export declare function permissionLeft(server: Server, cfg: NetworkConfig, owner: string, permission: PermissionRef): Promise<bigint | null>;
export declare function revokeCall(owner: string, permission: PermissionRef, latest: number): { func: xdr.HostFunction; expected: ExpectedCall };
