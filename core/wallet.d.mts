import type { Asset, FeeBumpTransaction, Keypair, Transaction, rpc, xdr } from '@stellar/stellar-sdk';
import type { ScanRange } from './approvals.mjs';
import type { NetworkConfig, NetworkName, OnSend, Server, TxDone, TxResult } from './network.mjs';
import type { Decoded } from './steq-core.mjs';

// Amounts are `bigint`s in a token's smallest unit ("units"), and network fees in stroops, unless a comment says otherwise.

type Units = bigint;
/** A contract address (C...). */
type Contract = string;
type PerNetwork<T = Contract> = Record<NetworkName, T>;

// ---------- tokens ----------

/** A token the wallet lists. */
export interface KnownAsset {
  code: string;
  name: string;
  decimals: number;
  /** its contract */
  sac: Contract;
  /** missing for a token without a classic asset */
  asset?: Asset;
}
export interface TokenBalance extends Omit<KnownAsset, 'asset'> {
  units: Units;
  /** for an account: whether it has the trustline the asset needs to arrive there */
  line?: boolean;
}
export declare function knownAssets(cfg: Pick<NetworkConfig, 'name' | 'passphrase'>): KnownAsset[];
export declare function formatUnits(units: Units, decimals?: number): string;
/** Throws on anything but a positive amount with at most `decimals` decimals. */
export declare function parseUnits(text: string | number, decimals?: number): Units;

// ---------- reading ----------

export declare function simulateCall(server: Server, cfg: NetworkConfig, contract: Contract, fn: string, args: xdr.ScVal[], source?: string): Promise<rpc.Api.SimulateTransactionResponse>;
/** What a contract answers, decoded by the SDK, or undefined on an error: check it before use. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export declare function readCall(server: Server, cfg: NetworkConfig, contract: Contract, fn: string, args?: xdr.ScVal[]): Promise<any>;
export declare function countedPages(
  counting: Promise<unknown>,
  pageAt: (start: number) => Promise<unknown[] | undefined>,
  size: number,
  max: number,
  failed: string,
): Promise<{ total: number; pages: unknown[][]; partial: boolean }>;
export declare function tokenBalance(server: Server, cfg: NetworkConfig, sac: Contract, holder: string): Promise<Units>;
export declare function balances(server: Server, cfg: NetworkConfig, holder: string): Promise<TokenBalance[]>;
/** Null when the account does not exist yet. */
export declare function accountXlm(server: Server, cfg: NetworkConfig, address: string): Promise<Units | null>;

/** The events of some ledgers. `lastLedger` is how far the nodes got, `complete` whether that was all of it. */
export declare function scanEvents(
  server: Server,
  filters: rpc.Api.EventFilter[],
  range: ScanRange & { step?: number },
): Promise<{ events: rpc.Api.EventResponse[]; lastLedger: number; complete: boolean }>;

interface Arrival {
  hash: string;
  /** milliseconds */
  at: number;
  from: string;
  to: string;
  /** paid by a contract inside a transaction this wallet sent */
  own?: boolean;
}
/** A listed token comes with its code and amount, any other one with its contract and raw units. */
export type IncomingTransfer =
  | (Arrival & { code: string; amount: string; contract?: undefined; units?: undefined; asset?: undefined })
  | (Arrival & { contract: Contract; units: string; asset: string | null; code?: undefined; amount?: undefined });
export declare function incomingTransfers(server: Server, cfg: NetworkConfig, addresses: string[], range: ScanRange): Promise<{ items: IncomingTransfer[]; lastLedger: number; complete: boolean }>;

// ---------- the vault ----------

export declare function vaultAddressOf(server: Server, cfg: NetworkConfig, factory: Contract, publicKey: Uint8Array): Promise<Contract | undefined>;
export declare function vaultAddressFor(cfg: Pick<NetworkConfig, 'passphrase'>, factory: Contract, publicKey: Uint8Array): Contract;
export declare function vaultStates(server: Server, cfg: NetworkConfig, factory: Contract, publicKeys: Uint8Array[]): Promise<{ vault: Contract; state: 'ours' | 'moved' | 'none' }[]>;
export declare function vaultExists(server: Server, cfg: NetworkConfig, vault: Contract): Promise<boolean>;
/** Null when there is no vault. */
export declare function vaultPublicKey(server: Server, cfg: NetworkConfig, vault: Contract): Promise<Uint8Array | null>;
export declare function vaultFee(server: Server, cfg: NetworkConfig, factory: Contract, publicKey: Uint8Array): Promise<Units>;

export interface SendOptions {
  /** the most the user approved, in stroops */
  maxFee?: bigint | null;
  /** hears of every transaction before it leaves */
  onSend?: OnSend;
}
export declare function deployVault(server: Server, cfg: NetworkConfig, courier: Keypair, factory: Contract, publicKey: Uint8Array, options?: SendOptions): Promise<{ hash: string; result: TxResult; vault: Contract }>;

/** A simulated call, ready for the review: nothing is signed yet. */
export interface Prepared {
  hostFnXdr: string;
  authXdr: string[];
  /** what the vault would authorize */
  calls: Decoded[];
  /** the most it can cost */
  feeStroops: bigint;
}
export declare function prepareVaultRotate(server: Server, cfg: NetworkConfig, call: { courierPub: string; vault: Contract; newPublicKey: Uint8Array }): Promise<Prepared>;
export declare function prepareVaultTransfer(server: Server, cfg: NetworkConfig, call: { courierPub: string; vault: Contract; sac: Contract; to: string; units: Units }): Promise<Prepared>;
/** @param call.errors what the called contract's error numbers mean @param call.site a website asks for it */
export declare function prepareDappCall(
  server: Server,
  cfg: NetworkConfig,
  call: { courierPub: string; vault: Contract; func: xdr.HostFunction; errors?: Record<number, string>; site?: boolean },
): Promise<Prepared>;
export declare function touchesContract(decoded: Decoded, contract: Contract): boolean;

export type SignPrepared = Pick<Prepared, 'hostFnXdr' | 'authXdr'> & {
  courier: Keypair;
  vault: Contract;
  mlDsaSecret: Uint8Array;
};
export declare function sendPreparedVaultTx(server: Server, cfg: NetworkConfig, call: SignPrepared & SendOptions): Promise<TxDone>;
/** The signed transaction as XDR, not sent. */
export declare function signVaultTxXdr(server: Server, cfg: NetworkConfig, call: SignPrepared & Pick<SendOptions, 'maxFee'>): Promise<string>;
export declare function assertOwnCall(entries: xdr.SorobanAuthorizationEntry[], func: xdr.HostFunction, vault: Contract): void;
export declare function assertAuthUnchanged(ready: Transaction | FeeBumpTransaction, shown: xdr.SorobanAuthorizationEntry[]): void;

/** @returns warnings, none when all is well; throws when the recipient cannot get it */
export declare function checkRecipient(server: Server, cfg: NetworkConfig, assetCode: string, to: string): Promise<string[]>;
/** @returns null if `to` can receive the asset, or why not */
export declare function canReceive(server: Server, cfg: NetworkConfig, sac: Contract, to: string): Promise<string | null>;

// ---------- the courier ----------

export declare const COURIER_KEEP_XLM: number;
export declare const COURIER_FEE_CUSHION_XLM: number;
export declare const COURIER_NFT_FEE_CAP_STROOPS: bigint;
export declare const COURIER_NFT_BUDGET_STROOPS: bigint;

export declare function courierSubmit(
  server: Server,
  cfg: NetworkConfig,
  courier: Keypair,
  op: xdr.Operation,
  options?: SendOptions & {
    /** a classic operation: sent without a simulation */
    classic?: boolean;
    /** looks at the exact transaction right before it is signed */
    check?: (ready: Transaction) => void;
    /** XLM the transaction itself takes from the courier, in stroops */
    spends?: bigint;
  },
): Promise<TxDone>;
export declare function sweepCourier(server: Server, cfg: NetworkConfig, courier: Keypair, vault: Contract, times?: number): Promise<{ code: string; units: Units; decimals: number; hash: string }[]>;
export declare function courierTokenTransfer(server: Server, cfg: NetworkConfig, courier: Keypair, contract: Contract, to: string, units: Units): Promise<TxDone>;
export declare function courierAuthCalls(entries: xdr.SorobanAuthorizationEntry[] | null | undefined): Decoded[];
export declare function courierNftTransfer(server: Server, cfg: NetworkConfig, courier: Keypair, contract: Contract, to: string, tokenId: number, options?: { maxFee?: bigint }): Promise<TxDone>;
export declare function nftMoveAllowance(xlm: { spendable: bigint; keep: bigint; spent: bigint }): bigint;
/** @param courier its address */
export declare function depositLimits(server: Server, cfg: NetworkConfig, courier: string, times?: number): Promise<{ code: string; decimals: number; held: Units; max: Units }[]>;
export declare function depositToVault(server: Server, cfg: NetworkConfig, courier: Keypair, vault: Contract, code: string, units: Units): Promise<{ hash: string; units: Units }>;
export declare function addCourierTrustline(server: Server, cfg: NetworkConfig, courier: Keypair, code?: string): Promise<TxDone>;
/** The hash, or null if there was nothing to remove. */
export declare function removeCourierTrustline(server: Server, cfg: NetworkConfig, courier: Keypair, code?: string): Promise<string | null>;
export declare function spendableXlm(server: Server, address: string): Promise<Units>;
/** Null when there is not enough XLM to move. */
export declare function moveCourierXlm(server: Server, cfg: NetworkConfig, from: Keypair, to: string): Promise<{ hash: string; units: Units } | null>;
/** Null when the account cannot be closed. */
export declare function closeCourierInto(server: Server, cfg: NetworkConfig, from: Keypair, to: string): Promise<{ hash: string; units: Units } | null>;
export declare function payCourier(server: Server, cfg: NetworkConfig, from: Keypair, to: string, units: Units): Promise<TxDone>;

// ---------- swaps and prices ----------

export type Venue = 'soroswap' | 'aquarius' | 'sushi' | 'curve';
export interface AquariusHop {
  tokens: Contract[];
  /** 32 bytes, as hex */
  pool: string;
  tokenOut: Contract;
}
/** How a swap goes: the tokens on the way, and what its venue needs besides. */
export interface SwapRoute {
  path: Contract[];
  venue: Venue;
  chain?: AquariusHop[];
  /** SushiSwap's fee tier of each hop */
  fees?: number[];
  curve?: { pool: Contract; i: number; j: number };
}
export interface SwapQuote extends SwapRoute {
  out: Units;
  /** hundredths of a percent */
  impactBps: number;
}
export declare const SOROSWAP_ROUTER: PerNetwork;
export declare const AQUARIUS_ROUTER: PerNetwork;
export declare const SUSHI_V3: Partial<PerNetwork<{ router: Contract; factory: Contract }>>;
export declare const CURVE_STABLESWAP: Partial<PerNetwork<{ factory: Contract }>>;
export declare function curvePools(server: Server, cfg: NetworkConfig): Promise<{ pool: Contract; coins: Contract[] }[]>;
export declare function curvePoolCoins(pool: Contract): Contract[] | null;
export declare function quoteSwap(server: Server, cfg: NetworkConfig, swap: { fromSac: Contract; toSac: Contract; units: Units; venues?: Venue[] }): Promise<SwapQuote>;
/** Without a route it goes through Soroswap's pool of the two tokens. */
export declare function prepareVaultSwap(
  server: Server,
  cfg: NetworkConfig,
  swap: Partial<SwapRoute> & { courierPub: string; vault: Contract; fromSac: Contract; toSac: Contract; units: Units; minOut: Units; deadlineSec: number },
): Promise<Prepared>;

export interface UsdPrice {
  usd: number;
  /** seconds */
  at: number;
}
export interface OraclePrice {
  /** the median of the fresh feeds, null when there is none */
  usd: number | null;
  sources: { name: string; usd: number; ageSec: number; used: boolean }[];
  /** how far the feeds are apart, 0.01 is 1% */
  spread: number;
}
export declare const ORACLE_SPREAD_LIMIT: number;
/** By asset code; empty on testnet. */
export declare function usdPrices(server: Server, cfg: NetworkConfig, codes?: string[]): Promise<Record<string, UsdPrice>>;
export declare function oraclePrices(server: Server, cfg: NetworkConfig, codes: string[]): Promise<Record<string, OraclePrice>>;

// ---------- NFTs and the marketplace ----------

export interface NftCollection {
  contract: Contract;
  name: string;
  symbol: string;
  balance: number;
  /** the contract can list what an owner has */
  enumerable: boolean;
  tokens: { id: number; uri: string | null }[];
}
export declare const DEMO_NFT: PerNetwork;
export declare const GENESIS_65_NFT: PerNetwork;
export declare const GENESIS_V1_NFT: PerNetwork;
export declare const LATTICE_NFT: Partial<PerNetwork>;
export declare const NFT_OWNERS: number;
/** Null if this is not an NFT contract. */
export declare function nftCollection(server: Server, cfg: NetworkConfig, contract: Contract, owner: string, hintIds?: number[]): Promise<NftCollection | null>;
/** Token ids per contract. */
export type FoundNfts = Record<Contract, number[]>;
export declare function discoverNfts(server: Server, cfg: NetworkConfig, owner: string, range: ScanRange): Promise<{ found: FoundNfts; lastLedger: number; complete: boolean }>;
export declare function discoverNftsOf(server: Server, cfg: NetworkConfig, owners: string[], range: ScanRange): Promise<{ found: Record<string, FoundNfts>; lastLedger: number; complete: boolean }>;
export declare function nftCall(contract: Contract, fn: string, args: xdr.ScVal[]): xdr.HostFunction;

export interface MarketListing {
  id: string;
  seller: string;
  nft: Contract;
  tokenId: number;
  payToken: Contract;
  price: Units;
  /** seconds */
  listedAt: number;
}
export declare const MARKETPLACE: PerNetwork;
/** `partial`: a page could not be read. */
export declare function marketListingsPage(server: Server, cfg: NetworkConfig, market: Contract, options?: { nft?: Contract; max?: number }): Promise<{ items: MarketListing[]; total: number; partial: boolean }>;
export declare function marketListings(server: Server, cfg: NetworkConfig, market: Contract): Promise<MarketListing[]>;
/** Null when it is sold or cancelled. */
export declare function marketListing(server: Server, cfg: NetworkConfig, market: Contract, id: string | bigint): Promise<MarketListing | null>;
/** `volume` by payment token. */
export declare function marketStats(server: Server, cfg: NetworkConfig, market: Contract, nft: Contract): Promise<{ sales: number; volume: Record<Contract, Units> }>;
export declare const marketCalls: {
  list(market: Contract, call: { vault: Contract; nft: Contract; tokenId: number; payToken: Contract; price: Units }): xdr.HostFunction;
  buy(market: Contract, call: { vault: Contract; id: string | bigint; payToken: Contract; price: Units }): xdr.HostFunction;
  cancel(market: Contract, call: { id: string | bigint }): xdr.HostFunction;
  setPrice(market: Contract, call: { id: string | bigint; price: Units }): xdr.HostFunction;
};

// ---------- the vault directory ----------

export declare const DIRECTORY: PerNetwork;
export declare function vaultKeyHash(publicKey: Uint8Array): Uint8Array;
/** `replaced`: listed, but they answer to another key since. `restore`: the entry was archived, this simulation brings it back. */
export declare function findVaultsByKey(server: Server, cfg: NetworkConfig, publicKey: Uint8Array): Promise<{ vaults: Contract[]; replaced: Contract[]; restore: rpc.Api.SimulateTransactionRestoreResponse | null }>;
/** What the directory lists for a key: the vault that obeys it, and one that was changed to other words since. */
export interface ListedVault {
  vault: Contract | null;
  replaced: Contract | null;
}
export declare function vaultToOpen(listed: ListedVault | null, created: { vault: Contract; replaced: boolean } | null): Contract | null;
export declare function restoreDirectoryEntry(server: Server, cfg: NetworkConfig, courier: Keypair, sim: rpc.Api.SimulateTransactionRestoreResponse): Promise<TxDone>;
export declare function registerVault(server: Server, cfg: NetworkConfig, entry: { courier: Keypair; vault: Contract; mlDsaSecret: Uint8Array; maxFee?: bigint; onSend?: OnSend }): Promise<TxDone>;

// ---------- the launchpad ----------

/** A pair on the STEQ DEX. */
export interface LaunchPair {
  token: Contract;
  quote: Contract;
  dev: string;
  devFeeBps: number;
  quoteReserve: Units;
  tokenReserve: Units;
  shares: Units;
  locked: Units;
  devFees: Units;
  devFeesClaimed: Units;
  volume: Units;
  trades: number;
  /** seconds */
  createdAt: number;
}
/** A launched token and its pool. */
export interface LaunchedPool {
  token: Contract;
  creator: string;
  name: string;
  symbol: string;
  image: string;
  /** seconds */
  createdAt: number;
  index: number;
  quote: Contract;
  virtualReserve: Units;
  quoteReserve: Units;
  tokenReserve: Units;
  creatorFeeBps: number;
  devFees: Units;
  devFeesClaimed: Units;
  volume: Units;
  trades: number;
  graduated: boolean;
  /** where the dev fees go if the dev redirected them */
  feeTo: string | null;
  /** its pair on the STEQ DEX, once graduated */
  pair: LaunchPair | null;
  /** what is left of the supply after the burn */
  supply: Units;
}
/** The parts a price is worked out from. */
export type PricedPool = Pick<LaunchedPool, 'virtualReserve' | 'quoteReserve' | 'tokenReserve' | 'graduated'> & {
  pair?: Pick<LaunchPair, 'quoteReserve' | 'tokenReserve'> | null;
  supply?: Units;
};
export interface LaunchTradeEvent {
  ledger: number;
  /** milliseconds */
  at: number;
  hash: string;
  trader: string;
  buy: boolean;
  amount: Units;
  tokens: Units;
  creatorFee: Units;
  quoteReserve: Units;
  tokenReserve: Units;
  /** a trade on a STEQ DEX pair, not on the curve */
  dex: boolean;
  quote: Contract | null;
}
export type LaunchInfoField = 'description' | 'website' | 'x' | 'telegram' | 'other';
export type LaunchInfo = Record<LaunchInfoField, string>;
export interface LaunchQuoteAsset {
  code: string;
  /** its symbol at the oracle */
  oracle: string;
  sac: Contract;
}

export declare const LAUNCHPAD: PerNetwork;
export declare const LAUNCH_ORACLE: PerNetwork;
export declare const LAUNCH_QUOTES: PerNetwork<LaunchQuoteAsset[]>;
export declare const LAUNCH_START_USD: number;
export declare const LAUNCH_SUPPLY: Units;
export declare const LAUNCH_POOL_FEE_BPS: number;
export declare const LAUNCH_MAX_CREATOR_FEE_BPS: number;
export declare const LAUNCH_GRAD_MULT: bigint;
export declare const LAUNCH_INFO_FIELDS: LaunchInfoField[];
export declare const LAUNCH_MAX_DESCRIPTION: number;
export declare const LAUNCH_MAX_LINK: number;
export declare const LAUNCH_MAX_FIRST_BUY_BPS: bigint;
export declare const LAUNCH_RESERVED_SYMBOLS: string[];
export declare const LAUNCH_LOGO_MAX_BYTES: number;

/** Of one whole token, in the pool's quote asset. */
export declare function launchPrice(pool: PricedPool): number;
export declare function launchMcap(pool: PricedPool): number;
/** 0 to 1. */
export declare function launchBonded(pool: Pick<PricedPool, 'graduated' | 'virtualReserve' | 'quoteReserve'>): number;
export declare function launchLiquidity(pool: Pick<PricedPool, 'graduated' | 'quoteReserve' | 'pair'>): Units;

export declare function launchpadPools(server: Server, cfg: NetworkConfig, launchpad: Contract, options?: { max?: number }): Promise<{ items: LaunchedPool[]; total: number; partial: boolean }>;
/** Null if the token was not launched here. */
export declare function launchpadPool(server: Server, cfg: NetworkConfig, launchpad: Contract, token: Contract): Promise<LaunchedPool | null>;
export declare function launchpadPairs(server: Server, cfg: NetworkConfig, launchpad: Contract, token: Contract): Promise<LaunchPair[]>;
export declare function launchpadShare(server: Server, cfg: NetworkConfig, launchpad: Contract, token: Contract, quote: Contract, owner: string): Promise<Units>;
export declare function launchpadQuote(server: Server, cfg: NetworkConfig, launchpad: Contract, side: 'buy' | 'sell', token: Contract, amount: Units): Promise<Units>;
export declare function launchpadQuoteUsed(server: Server, cfg: NetworkConfig, launchpad: Contract, token: Contract, amount: Units): Promise<Units>;
export declare function launchpadSwapQuote(server: Server, cfg: NetworkConfig, launchpad: Contract, swap: { token: Contract; quote: Contract; buy: boolean; amount: Units }): Promise<Units>;
export declare function launchAddLiquidity(pair: Pick<LaunchPair, 'tokenReserve' | 'quoteReserve' | 'shares'>, maxToken: Units, maxQuote: Units): { token: Units; quote: Units; shares: Units };
export declare function launchRemoveLiquidity(pair: Pick<LaunchPair, 'tokenReserve' | 'quoteReserve' | 'shares'>, shares: Units): { token: Units; quote: Units };
export declare function launchQuoteOf(network: NetworkName, sac: Contract): LaunchQuoteAsset | null;
export declare function launchOraclePrice(server: Server, cfg: NetworkConfig, network: NetworkName, code: string): Promise<UsdPrice | null>;
/** Units per token contract. */
export declare function launchBalances(server: Server, tokens: Contract[], holder: string): Promise<Record<Contract, Units>>;
export declare function launchTokenTransferCall(token: Contract, call: { vault: Contract; to: string; units: Units }): xdr.HostFunction;
/** The token already launched with this symbol, or null. */
export declare function launchTokenOf(server: Server, cfg: NetworkConfig, launchpad: Contract, symbol: string): Promise<Contract | null>;
export declare function launchInfoScVal(info?: Partial<LaunchInfo>): xdr.ScVal;
export declare function launchpadInfo(server: Server, cfg: NetworkConfig, launchpad: Contract, token: Contract): Promise<LaunchInfo | null>;
export declare function launchpadTrades(server: Server, cfg: NetworkConfig, launchpad: Contract, token: Contract, range: ScanRange): Promise<LaunchTradeEvent[]>;
export declare function launchTokenAddresses(server: Server, token: Contract, range: ScanRange): Promise<string[]>;
export declare function launchHolderBalances(server: Server, token: Contract, holders: string[]): Promise<Record<string, Units>>;
export declare function launchLogoCall(launchpad: Contract, token: Contract, image: Uint8Array): xdr.HostFunction;
export declare function launchLogos(server: Server, launchpad: Contract, tokens: Contract[]): Promise<Record<Contract, Uint8Array | null>>;
/** Null if it is not an image STEQ shows. */
export declare function logoMime(image: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null;

export declare const launchpadCalls: {
  launch(
    launchpad: Contract,
    call: { vault: Contract; name: string; symbol: string; quote: Contract; feeBps: number; logo: Uint8Array | null; info: Partial<LaunchInfo>; salt: Uint8Array; firstBuy: Units; minOut: Units },
  ): xdr.HostFunction;
  buy(launchpad: Contract, call: { vault: Contract; token: Contract; amount: Units; minOut: Units }): xdr.HostFunction;
  sell(launchpad: Contract, call: { vault: Contract; token: Contract; amount: Units; minOut: Units }): xdr.HostFunction;
  claim(launchpad: Contract, call: { token: Contract }): xdr.HostFunction;
  redirectFees(launchpad: Contract, call: { token: Contract; to: string }): xdr.HostFunction;
  swap(launchpad: Contract, call: { vault: Contract; token: Contract; quote: Contract; buy: boolean; amount: Units; minOut: Units }): xdr.HostFunction;
  addLiquidity(launchpad: Contract, call: { vault: Contract; token: Contract; quote: Contract; maxToken: Units; maxQuote: Units; minShares: Units }): xdr.HostFunction;
  removeLiquidity(launchpad: Contract, call: { vault: Contract; token: Contract; quote: Contract; shares: Units; minToken: Units; minQuote: Units }): xdr.HostFunction;
  createPair(launchpad: Contract, call: { vault: Contract; token: Contract; quote: Contract; tokenAmount: Units; quoteAmount: Units }): xdr.HostFunction;
  claimPair(launchpad: Contract, call: { token: Contract; quote: Contract }): xdr.HostFunction;
};
