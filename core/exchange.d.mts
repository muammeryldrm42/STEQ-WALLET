import type { Asset, Keypair } from '@stellar/stellar-sdk';
import type { NetworkConfig, OnSend, Sent, Server } from './network.mjs';

export interface PaymentMemo {
  type: 'text' | 'id';
  value: string;
}
export interface Recipient {
  kind: 'muxed' | 'account' | 'contract';
  /** the plain G... or C... address */
  base: string;
}
/** The fields of a Horizon payment record that are looked at. */
export interface PaymentRecord {
  type: string;
  to?: string;
  from?: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  to_muxed_id?: string;
  transaction?: { memo_type?: string; memo?: string };
}

export { INCLUSION_FEE_STROOPS as PAYMENT_FEE_STROOPS } from './fees.mjs';
export declare const isMemoId: (text: string) => boolean;
export declare function readMemo(text: string | null | undefined, type?: PaymentMemo['type']): PaymentMemo | null;
/** Null when it is not an address at all. */
export declare function readRecipient(address: string): Recipient | null;
export declare function memoRequired(server: Server, account: string): Promise<boolean>;
/** @param listed "CODE:ISSUER" of the classic assets that count */
export declare function looksLikeService(payments: PaymentRecord[], address: string, listed: Set<string>): boolean;

/** The network refused the payment: nothing moved. */
export declare class RefusedError extends Error {}
/** The payment is too long ago for the nodes to know. */
export declare class ForgottenError extends Error {}

/** @returns the hash once it went through, null once it never can */
export declare function settled(server: Server, sent: Sent, again?: () => unknown): Promise<string | null>;
/** @returns the transaction hash */
export declare function payWithMemo(
  server: Server,
  cfg: NetworkConfig,
  courier: Keypair,
  payment: {
    to: string;
    asset: Asset;
    /** whole units, as text */
    amount: string;
    memo: PaymentMemo | null;
    /** the ledger that brought the money to the courier: nothing is built before the node has it */
    after?: number;
    onSend?: OnSend;
  },
): Promise<string>;
