import type { Keypair } from '@stellar/stellar-sdk';
import type { VaultKeys } from './steq-core.mjs';

export declare function generateMnemonic(): string;
export declare function normalizeMnemonic(text: string): string;
export declare function isValidMnemonic(text: string): boolean;
/** The 64-byte BIP39 seed. */
export declare function seedFromMnemonic(mnemonic: string): Uint8Array;
/** Ed25519, SEP-0005 path m/44'/148'/index'. */
export declare function courierKeypair(seed: Uint8Array, index?: number): Keypair;
/** ML-DSA-87. */
export declare function vaultKeys(seed: Uint8Array, index?: number): VaultKeys;
