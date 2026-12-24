import type { NetworkConfig, Server } from './network.mjs';

/** A line of a Horizon account's `balances`. */
export interface HorizonBalance {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
}
export interface UnlistedAsset {
  code: string;
  issuer: string | null;
  /** whole units, as text */
  amount: string;
}
/** What a token contract says about itself. */
export interface TokenInfo {
  contract: string;
  code: string;
  name: string;
  decimals: number;
  /** only when the contract really is the one of that classic asset */
  issuer: string | null;
}
export declare function unlistedAssets(balances: HorizonBalance[] | null | undefined, known: { code: string; asset?: { issuer?: string } }[]): UnlistedAsset[];
export declare const cleanLabel: (text: unknown, max: number) => string;
/** Null when the contract does not answer like a token. */
export declare function tokenInfo(server: Server, cfg: NetworkConfig, contract: string): Promise<TokenInfo | null>;
export declare function tokenContract(cfg: Pick<NetworkConfig, 'passphrase'>, text: string): string;
/** Units per contract. */
export declare function otherBalances(server: Server, cfg: NetworkConfig, contracts: string[], holder: string): Promise<Record<string, bigint>>;
