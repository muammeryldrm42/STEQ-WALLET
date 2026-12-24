import type { Account, FeeBumpTransaction, Transaction, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';

export type NetworkName = 'testnet' | 'mainnet';

export interface NetworkConfig {
  name: NetworkName;
  passphrase: string;
  /** public RPC nodes, the preferred one first */
  rpc: string[];
  /** the faucet of testnet, null on mainnet */
  friendbot: string | null;
  explorer: string;
}

/** The SDK's RPC client behind retries and fallbacks (see `resilient`), with a few reads of its own. */
export type Server = Omit<rpc.Server, 'getLatestLedger'> & {
  /** only the number: a node's own answer brings the whole ledger along */
  getLatestLedger(): Promise<{ sequence: number }>;
};

export interface Connection {
  /** for everything that is signed or sent */
  server: Server;
  /** for searches through many ledgers of events */
  scanner: Server;
  /** for pages only: a second node is asked when the first one is slow */
  reader: Server;
  url: string;
  cfg: NetworkConfig;
}

/** A transaction on its way: its last ledger, or else the time in seconds it runs out. */
export interface Sent {
  hash: string;
  last?: number;
  until?: number;
}
/** Hears of a transaction right before it leaves, with its last ledger. */
export type OnSend = (sent: { hash: string; last: number }) => unknown;

/** What the network answers about a transaction that went through. */
export type TxResult = rpc.Api.GetSuccessfulTransactionResponse;
/** ... or that is on the ledger as a failed one. */
export type TxFailure = rpc.Api.GetFailedTransactionResponse;

export interface TxDone {
  hash: string;
  result: TxResult;
  /** null when the node left it out */
  feeCharged: bigint | null;
}

export type Verdict =
  | { status: 'SUCCESS'; result: TxResult }
  | { status: 'FAILED'; result: TxFailure }
  | { status: 'NEVER' | 'FORGOTTEN'; result?: undefined };

export declare const NETWORKS: Record<NetworkName, NetworkConfig>;
export declare const TX_LEDGERS: number;

export declare function networkConfig(name: string): NetworkConfig;
export declare function resilient(
  servers: rpc.Server[],
  maxParallel?: number,
  options?: { secondMs?: number; ledgers?: { newest: number; ours: number } },
): Server;
export declare function connect(name: string, override?: string): Promise<Connection>;

export declare function isMissing(e: unknown): boolean;
export declare function errorText(e: unknown): string;

export declare function newTx(account: Account, cfg: Pick<NetworkConfig, 'passphrase'>, last?: number): TransactionBuilder;
export declare class NotTakenError extends Error {}
export declare class UndecidedError extends Error {}
export declare function lookUp(server: Server, sent: Sent): Promise<Verdict | { status: 'OPEN'; result?: undefined }>;
export declare function decided(server: Server, sent: Sent, options?: { again?: () => unknown; every?: number; patience?: number }): Promise<Verdict>;
export declare function offerAgain(server: Server, tx: Transaction | FeeBumpTransaction, looks: number): void;
export declare function sendAndWait(server: Server, tx: Transaction | FeeBumpTransaction, options?: { last?: number; onSend?: (sent: Sent) => unknown }): Promise<TxDone>;

export declare function feeOf(result: { resultXdr?: xdr.TransactionResult } | null | undefined): bigint | null;
export declare function rememberFee(hash: string, fee: bigint): void;
export declare function chargedFee(hash: string): bigint | null;

export declare function friendbot(cfg: Pick<NetworkConfig, 'friendbot'>, address: string): Promise<boolean>;
export declare function waitForAccount(server: Server, address: string, hint?: string): Promise<Account>;
