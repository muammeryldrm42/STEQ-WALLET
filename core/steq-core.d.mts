import type { xdr } from '@stellar/stellar-sdk';

export interface VaultKeys {
  /** 2,592 bytes */
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** One contract call the vault is asked to authorize, with the calls it leads to. */
export interface Decoded {
  /** null when it creates a contract */
  contract: string | null;
  fn: string;
  /** the values as the SDK decodes them */
  args: unknown[];
  subs: Decoded[];
}

/** A call STEQ expects. A sub-call marked `optional` may be missing. */
export interface ExpectedCall {
  contract: string;
  fn: string;
  args: unknown[];
  subs?: ExpectedCall[];
  optional?: boolean;
}

export type AuthPreimage = xdr.HashIdPreimageSorobanAuthorization | xdr.HashIdPreimageSorobanAuthorizationWithAddress;

export declare const SIGNING_CONTEXT: Uint8Array;
export declare const DIRECTORY_CONTEXT: Uint8Array;
export declare const PUBLIC_KEY_BYTES: number;
export declare const SIGNATURE_BYTES: number;
export declare const SIGNATURE_TTL_LEDGERS: number;

export declare function deriveVaultKeys(seed: Uint8Array, index?: number): VaultKeys;

/** The address an authorization is for, or null when it is the transaction's own source. */
export declare function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null;
export declare function signVaultAuthEntry(entry: xdr.SorobanAuthorizationEntry, secretKey: Uint8Array, validUntilLedger: number, networkPassphrase: string, vaultAddress: string): Promise<xdr.SorobanAuthorizationEntry>;
export declare function signVaultEntries(entries: xdr.SorobanAuthorizationEntry[], vaultAddress: string, secretKey: Uint8Array, validUntilLedger: number, networkPassphrase: string): Promise<xdr.SorobanAuthorizationEntry[]>;

export declare function decodeInvocation(invocation: xdr.SorobanAuthorizedInvocation): Decoded;
export declare function describeInvocation(invocation: xdr.SorobanAuthorizedInvocation, depth?: number): string[];
export declare function matchesExpectedCalls(actual: Decoded[], expected: ExpectedCall[]): boolean;

/** SEP-53: text or bytes. */
export declare function directoryMessage(networkPassphrase: string, directory: string, vault: string): Uint8Array;
export declare function signDirectoryEntry(networkPassphrase: string, directory: string, vault: string, secretKey: Uint8Array): Uint8Array;
export declare function signVaultMessage(message: string | Uint8Array, secretKey: Uint8Array): Uint8Array;
export declare function verifyVaultMessage(message: string | Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean;
export declare function signVaultPreimage(preimage: xdr.HashIdPreimage, secretKey: Uint8Array, networkPassphrase: string, vaultAddress: string): Uint8Array;
export declare function isForNetwork(body: AuthPreimage, networkPassphrase: string): boolean;
export declare function preimageBody(preimage: xdr.HashIdPreimage): AuthPreimage | null;
