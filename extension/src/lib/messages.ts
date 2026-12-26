// Typed messages between the UI pages and the background service worker.
// Secrets never travel in these messages except the seed phrase itself, and
// only in the two moments the user must see it: creation and an explicit,
// password-protected reveal.

import type { DepthStep, PoolSlot } from '../../../core/chart-math.mjs';

export type { DepthStep, PoolSlot };

export type NetworkName = 'testnet' | 'mainnet';

export interface AssetBalance {
  code: string;
  name: string;
  decimals: number;
  amount: string; // decimal string
  usd: number | null;
  price: number | null;
  /** 'oracle': Reflector; 'market': last day's trades on the Stellar network (Horizon) */
  priceSource?: 'oracle' | 'market';
  /** token contract address */
  sac?: string;
  /** classic asset issuer (G...), if the token is a classic asset */
  issuer?: string;
}

export interface HistoryItem {
  at: number;
  kind: 'send' | 'swap' | 'deploy' | 'sweep' | 'trustline' | 'courier' | 'receive' | 'dapp' | 'defi';
  hash: string;
  summary: string;
  ok: boolean;
  /** incoming transfers: which of our addresses received it */
  to?: 'vault' | 'courier';
  /** incoming transfers that look like spam or address poisoning */
  warning?: string;
  /** network fee actually charged, in XLM */
  fee?: string;
}

/** What a click on the toolbar icon opens. */
export type OpenAs = 'panel' | 'popup';

export interface WalletState {
  hasWallet: boolean;
  unlocked: boolean;
  network: NetworkName;
  vault: string | null;
  courier: string | null;
  courierIndex: number;
  autoLockMin: number;
  explorer: string;
  lockedUntil: number | null;
  accountId: string;
  accountName: string;
  /** this vault was on the ledger before */
  vaultSeen: boolean;
  openAs: OpenAs;
}
/** Pages that show what they showed last until the ledger has answered. */
export type SeenPage = 'market' | 'launchpad' | 'defi';

export interface AccountSummary {
  id: string;
  name: string;
  /** whose words it comes from: the ones new accounts are made from, the ones from before a key change, or its own */
  words: 'main' | 'old' | 'other';
  /** its words are not in this browser any more */
  gone: boolean;
  active: boolean;
  vault: string | null;
  xlm: string | null; // vault + courier XLM on the current network
  /** which recovery phrase the account comes from (accounts with the same value share one phrase) */
  seedId?: string;
}

export interface Overview {
  vault: string;
  deployed: boolean;
  /** the vault answers to other words than this wallet's: its key was changed elsewhere */
  keyChanged: boolean;
  courier: string;
  courierXlm: string | null; // null = courier account not created yet
  courierFunded: boolean;
  courierNeedsXlm: string; // XLM needed to cover reserve and fees
  assets: AssetBalance[];
  courierAssets: { code: string; amount: string }[];
  /** the assets that need a trustline and can arrive on the courier */
  courierLines: string[];
  totalUsd: number | null;
  /** vault + courier, per asset, and in USD */
  totals: { code: string; amount: string; usd: number | null }[];
  totalUsdAll: number | null;
  pricesFrom: string | null;
  /** XLM that "Move everything" leaves on the courier for fees */
  courierKeeps: number;
  /** testnet, when it is overfull and there is no vault yet: the most creating it can cost right now, in XLM */
  crowdedVaultXlm: number | null;
  /** transactions the network is taking its time with, in words */
  onItsWay: string[];
  /** a change of vault key that is not finished yet */
  changingKey: boolean;
  /** the vault is not in the vault directory yet, so its words alone do not find it */
  unrecorded: boolean;
  /** another vault that answered to these words before and has newer ones now */
  replacedVault: string | null;
  /** how the last key change ended, until it was shown */
  rotated: RotationEnd | null;
}

/** Another courier from the same words that holds money. `later` ones can be used, earlier ones emptied into the wallet. */
export interface OtherCourier {
  index: number;
  address: string;
  /** XLM it can give away (above its reserve) */
  xlm: string;
  tokens: { code: string; amount: string }[];
  later: boolean;
}

/** A classic asset on the courier that STEQ does not list; it is shown, never moved. */
export interface UnlistedAsset {
  code: string;
  issuer: string | null;
  amount: string;
}

export interface SendPreview {
  id: string;
  code: string;
  amount: string;
  to: string;
  calls: string[];
  feeXlm: string;
  warnings: string[];
  firstTime: boolean;
  /** name from the address book, if the recipient is saved there */
  contactName?: string;
  /** goes in two steps: the vault pays the courier, which pays it on as an ordinary payment (with the memo, if any) */
  onward?: { memo: string | null; memoType: 'text' | 'id' | null };
}

/** The second step of such a send while it has not gone through: the money is on the courier. */
export interface WaitingPayment {
  to: string;
  memo: string | null;
  code: string;
  amount: string;
}

/** A token in the vault that STEQ does not list, as its own contract describes it. */
export interface OtherToken {
  contract: string;
  code: string;
  name: string;
  decimals: number;
  amount: string;
  /** the issuer of a classic asset, else null */
  issuer: string | null;
  /** added by the user (shown even when empty) */
  added: boolean;
  /** the listed or reserved token whose name it uses, or null */
  poses: string | null;
}

/** Someone who may take tokens or NFTs from the vault without another signature. */
export interface SpendingPermission {
  id: string;
  /** "up to 5 XLM", "every NFT you hold in ..." */
  what: string;
  /** the listed token it is about, or null */
  code: string | null;
  spender: string;
  /** the website STEQ signed it for in this browser, if known */
  site: string | null;
  /** "about 29 days" */
  ends: string;
}

/** A launchpad token that sits on the courier (someone sent it to the G address). */
export interface CourierLaunchToken {
  token: string;
  symbol: string;
  name: string;
  amount: string;
  /** its own on-chain logo, or null */
  logo: string | null;
  /** USD per token, where the quote asset has a price */
  price: number | null;
}

/** What the approval window shows for a website's request. */
export interface DappApproval {
  /** the request gives someone else permission to take tokens or NFTs later */
  permission?: boolean;
  id: string;
  origin: string;
  method: 'connect' | 'signTransaction' | 'signAuthEntry' | 'signMessage';
  network: NetworkName;
  vault: string;
  /** name of the account that signs */
  account: string;
  /** decoded calls the vault would authorize */
  calls: string[];
  /** what these calls can take out of the vault, worked out by STEQ */
  leaves?: string[];
  feeXlm?: string;
  message?: string;
  validForMin?: number;
  warnings: string[];
}

export interface NftToken {
  id: number;
  uri: string | null;
}
export interface NftCollection {
  contract: string;
  name: string;
  symbol: string;
  balance: number;
  enumerable: boolean;
  tokens: NftToken[];
  added: boolean;
  demo: boolean;
  /** why the collection looks like spam or a scam, or null */
  spam?: string | null;
}
/** An NFT someone sent to the courier instead of the vault. */
export interface CourierNft {
  contract: string;
  name: string;
  id: number;
  uri: string | null;
}
export interface NftList {
  collections: NftCollection[];
  scanError: boolean;
  /** the search for new ones has not reached today yet: ask again to go on */
  more?: boolean;
  demo: string | null;
}
export interface NftSendPreview {
  id: string;
  to: string;
  contactName?: string;
  calls: string[];
  feeXlm: string;
  warnings: string[];
}

export interface MarketListing {
  id: string;
  seller: string;
  nft: string;
  collection: string;
  tokenId: number;
  payToken: string;
  payCode: string;
  /** price formatted in the payment token */
  price: string;
  /** price in integer units, as a decimal string */
  priceUnits: string;
  /** price in USD where an oracle or market price is known */
  usd: number | null;
  listedAt: number;
  mine: boolean;
  /** the collection is one STEQ ships (STEQ Genesis) */
  known: boolean;
  /** why the collection looks like spam or a scam, or null */
  spam?: string | null;
}
export interface MarketCollection {
  contract: string;
  name: string;
  symbol: string;
  listed: number;
  /** lowest active price per payment token, formatted, e.g. "0.5 XLM" */
  floor: string | null;
  sales: number;
  volume: string[];
  known: boolean;
  /** why the collection looks like spam or a scam, or null */
  spam?: string | null;
}
export interface MarketData {
  market: string | null;
  vault: string;
  collections: MarketCollection[];
  listings: MarketListing[];
  payTokens: { code: string; sac: string }[];
  /** active listings in the whole market, and how many of them were loaded */
  total: number;
  shown: number;
}
export type MarketAction =
  | { action: 'list'; contract: string; tokenId: number; payCode: string; price: string; name?: string }
  | { action: 'buy'; id: string }
  | { action: 'cancel'; id: string }
  | { action: 'setPrice'; id: string; price: string };
export interface MarketPreview {
  id: string;
  title: string;
  details: { label: string; value: string }[];
  calls: string[];
  feeXlm: string;
  warnings: string[];
}

export interface LaunchPool {
  token: string;
  creator: string;
  name: string;
  symbol: string;
  image: string;
  createdAt: number;
  index: number;
  /** the quote asset the pool trades against: its contract and code (XLM, USDC, ...) */
  quote: string;
  quoteCode: string;
  /** USD price of the quote asset, where known */
  quoteUsd: number | null;
  /** quote per whole token */
  priceQuote: number;
  /** value of the whole supply, in the quote asset and in USD */
  mcapQuote: number;
  mcapUsd: number | null;
  volumeQuote: string;
  trades: number;
  creatorFeeBps: number;
  /** dev fees earned and not claimed yet, and claimed so far, formatted in the quote asset */
  devFeesQuote: string;
  devFeesClaimedQuote: string;
  /** real quote in the pool (the curve's, or the graduation pair's), formatted */
  liquidityQuote: string;
  /** moved into its STEQ DEX pair */
  graduated: boolean;
  /** where the dev fees go if the dev redirected them (for good); null: to the dev */
  feeTo: string | null;
  /** the dev fees were redirected to this vault */
  feesToMe: boolean;
  /** how far the curve is to graduation, 0 to 1 */
  bonded: number;
  /** real quote the curve must hold to graduate, formatted */
  lineQuote: string;
  /** the STEQ DEX graduation pair, once graduated, with this vault's position */
  pair: LaunchPairInfo | null;
  /** launched by this vault */
  mine: boolean;
  /** this vault's balance, formatted, and in units */
  holding: string;
  holdingUnits: string;
  /** why this token looks like an impersonation, or null */
  spam: string | null;
  /** the on-chain logo as a data: URI, or null */
  logo: string | null;
}
export interface LaunchPairInfo {
  quoteReserve: string;
  tokenReserve: string;
  /** all shares and the shares nobody owns (locked forever), as integers */
  shares: string;
  locked: string;
  lockedPct: number;
  /** this vault's shares, its percent of the pair and what they are worth now */
  myShares: string;
  myPct: number;
  myToken: string;
  myQuote: string;
}
export interface LaunchQuote {
  code: string;
  sac: string;
  usd: number | null;
  /** what the vault holds, formatted */
  balance: string;
}
export interface LaunchData {
  launchpad: string | null;
  vault: string;
  quotes: LaunchQuote[];
  pools: LaunchPool[];
  total: number;
  /** most US dollars one buy may spend in the app on this network, or null */
  maxBuyUsd: number | null;
  /** symbols nobody may launch */
  reserved?: string[];
  startUsd: number;
}
/** One holder of a launch token, with what the address is when the wallet knows it. */
export interface LaunchHolder {
  address: string;
  amount: string;
  /** share of the current supply, in percent */
  pct: number;
  label: 'curve' | 'pair' | 'dev' | 'you' | null;
}

export interface LaunchHolders {
  holders: LaunchHolder[];
  /** addresses holding a non-zero balance */
  count: number;
  /** true when the token is older than the RPC's event history: holders who never moved since may be missing */
  partial: boolean;
}

export interface LaunchTrade {
  at: number;
  hash: string;
  trader: string;
  buy: boolean;
  /** quote paid or received, formatted */
  amount: string;
  tokens: string;
  /** quote per whole token after the trade */
  priceQuote: number;
  /** a trade on the STEQ DEX pair (after graduation) */
  dex?: boolean;
}
export interface LaunchInfo {
  description: string;
  website: string;
  x: string;
  telegram: string;
  other: string;
}
export interface LaunchDetail {
  pool: LaunchPool;
  info: LaunchInfo | null;
  /** what the vault can spend in the pool's quote asset, formatted */
  quoteBalance: string;
  /** what the dev's own address holds now, formatted, and as a percent of the supply */
  devHolding: string;
  devShare: number;
  trades: LaunchTrade[];
  /** price after every trade, oldest first, starting at launch: unix seconds, quote per token */
  points: { t: number; price: number }[];
  /** trades older than the RPC keeps are not in the chart */
  partial: boolean;
}
export type LaunchAction =
  | { action: 'launch'; name: string; symbol: string; quote: string; feeBps: number; firstBuy: string; logo?: string; info?: Partial<LaunchInfo> }
  | { action: 'claim'; token: string }
  | { action: 'redirectFees'; token: string; to: string }
  | { action: 'send'; token: string; to: string; amount: string }
  | { action: 'logo'; token: string; logo: string }
  | { action: 'buy'; token: string; amount: string; slippageBps: number }
  | { action: 'sell'; token: string; amount: string; slippageBps: number }
  | { action: 'addLiquidity'; token: string; amount: string; slippageBps: number }
  | { action: 'removeLiquidity'; token: string; percent: number; slippageBps: number };

/** One of the two tokens of an Aquarius pool. Amounts are plain decimal text. */
export interface DefiToken {
  code: string;
  sac: string;
  decimals: number;
  inPool: string;
  /** what the vault holds of it */
  balance: string;
  price: number | null;
}
/** Liquidity between two prices, in a concentrated pool. */
export interface DefiRange {
  /** where it starts and ends, in the pool's ticks */
  ticks: [number, number];
  amounts: [string, string];
  usd: number | null;
  /** trading fees earned and not paid out yet */
  fees: [string, string];
  /** the price is inside: only then it earns */
  active: boolean;
}
/** What the vault has in a pool, and what the pool owes it. */
export interface DefiPosition {
  /** percent of the whole pool; null in a concentrated pool, where it depends on the price */
  pct: number | null;
  amounts: [string, string];
  usd: number | null;
  aqua: string;
  /** rewards somebody else pays on top of AQUA */
  extra: { code: string; amount: string }[];
  /** the price ranges in a concentrated pool; empty in any other */
  ranges: DefiRange[];
}
export interface DefiPool {
  pool: string;
  kind: 'standard' | 'stable' | 'concentrated';
  tokens: [DefiToken, DefiToken];
  /** the fee of every trade, in percent, and how much of that fee stays with the liquidity, in percent */
  feePct: number;
  keepsPct: number;
  /** everything in the pool, in dollars; null without prices (testnet) */
  usd: number | null;
  small: boolean;
  /** AQUA paid to the whole pool per day, and what that comes to per year in percent, at the current rate */
  aquaPerDay: string | null;
  aquaYearPct: number | null;
  /** other tokens somebody pays to the whole pool until a date */
  extra: { code: string; perDay: string; yearPct: number | null; until: number }[];
  /** Aquarius has paused deposits */
  paused: boolean;
  /** a concentrated pool: its price (as a square root, in smallest units), tick and spacing, the liquidity in range that shares the fees and the AQUA, and what one AQUA is worth */
  curve?: { sqrt: number; tick: number; spacing: number; active: number; rewarded: number; aquaUsd: number | null };
  mine: DefiPosition | null;
}
/** A pool's last days for its charts, from its own events. Times are in seconds. */
export interface DefiHistory {
  slots: PoolSlot[];
  /** what was really read */
  from: number;
  to: number;
  /** false when the nodes gave up before all the days asked for were read */
  complete: boolean;
  /** what volume and value are counted in: "usd", or the code of a token where there are no prices (testnet) */
  unit: string;
  /** the token a price reads best in: dollars, else XLM. A concentrated pool keeps the way its price ranges are in */
  quote: 0 | 1;
  /** neither token is worth a dollar: past amounts are counted at today's prices */
  todaysPrices: boolean;
}
export interface DefiData {
  router: string;
  pools: DefiPool[];
}
/** What was traded in a pool over the last day. */
export interface DefiDay {
  trades: number;
  /** how many hours were read: less than 24 when the nodes gave up */
  hours: number;
  volume: [string, string];
  usd: number | null;
  /** what those fees come to per year for the liquidity, in percent */
  feesYearPct: number | null;
}
export type DefiAction =
  | { action: 'add'; pool: string; /** which of the two tokens `amount` is of */ token: 0 | 1; amount: string; slippageBps: number; /** the ticks of the price range, in a concentrated pool */ range?: [number, number] }
  | { action: 'remove'; pool: string; percent: number; slippageBps: number; range?: [number, number] }
  | { action: 'claimFees'; pool: string; range: [number, number] }
  | { action: 'claim'; pool: string }
  | { action: 'claimExtra'; pool: string };

export interface RotationPreview {
  network: NetworkName;
  vault: string;
  oldCourier: string;
  newCourier: string;
  /** first bytes of the old and new ML-DSA-87 public keys, hex */
  oldKey: string;
  newKey: string;
  calls: string[];
  feeXlm: string;
  warnings: string[];
  /** spending permissions that outlive the key; STEQ takes them back right after the change */
  permissions: SpendingPermission[];
  /** false when the network did not answer everything about them */
  permissionsChecked: boolean;
}
export interface RotationResult {
  network: NetworkName;
  vault: string;
  hash: string;
  movedXlm: string;
  courier: string;
  oldCourier: string;
  /** what is still on the courier that was in use (controlled by the old words), or null when it was closed */
  leftover: string | null;
  /** what the old words still control: other accounts and vaults, in words */
  keep: string[];
  /** what the old words still hold on accounts of their own, in words (missing in results from before 0.5.33) */
  money?: string[];
  /** networks that could not be asked about that */
  unsure: NetworkName[];
  /** the vault was recorded in the vault directory under the new key */
  registered: boolean;
  /**
   * Spending permissions given with the old key (missing in results from before 0.5.36): how many were taken back, which
   * ones are still open (in words), and whether the network answered everything about them.
   */
  permissions?: { gone: number; open: string[]; checked: boolean };
}
/** A key change that is over: `done` is null when it did not go through. */
export interface RotationEnd {
  done: RotationResult | null;
  /** it stopped before anything was sent, but the user has seen the new words */
  unfinished?: boolean;
}

export interface Contact {
  id: string;
  name: string;
  address: string;
  /** for an exchange: the memo that goes with the address */
  memo?: string;
  memoType?: 'text' | 'id';
}

export interface SwapPreview {
  id: string;
  fromCode: string;
  toCode: string;
  amountIn: string;
  expectedOut: string;
  minOut: string;
  rate: string; // 1 fromCode = rate toCode
  slippagePct: number;
  impactPct: number;
  oracle: {
    deviationPct: number;
    source: string;
    feeds?: { code: string; usd: number | null; sources: { name: string; usd: number; ageMin: number; used: boolean }[] }[];
  } | null;
  /** token codes along the route, e.g. ["XLM", "USDC", "EURC"] */
  route?: string[];
  /** protocol that gave the best quote */
  venue?: 'Soroswap' | 'Aquarius' | 'SushiSwap v3' | 'Curve';
  calls: string[];
  feeXlm: string;
  warnings: string[];
  needsAck: boolean;
  expiresAt: number;
}

export type Request =
  | { type: 'state' }
  | { type: 'newMnemonic' }
  | { type: 'rotationStart'; password: string }
  | { type: 'rotationShown' | 'rotationDrop'; id: string }
  | { type: 'rotationPreview'; id: string }
  | { type: 'rotationConfirm'; id: string; password: string; acceptFee?: string }
  | { type: 'rotationSeen' }
  | { type: 'importWallet'; mnemonic: string; password: string; restored?: boolean }
  | { type: 'unlock'; password: string }
  | { type: 'lock' }
  | { type: 'setNetwork'; network: NetworkName }
  | { type: 'overview' }
  | { type: 'fundTestnet' }
  | { type: 'createVault'; acceptFee?: string }
  /** `token`: a token STEQ does not list, by contract. `plain`: the user was given no memo, send it as an ordinary payment. */
  | { type: 'prepareSend'; code: string; to: string; amount: string; token?: string; memo?: string; memoType?: 'text' | 'id'; plain?: boolean }
  | { type: 'waitingPayment' }
  | { type: 'finishPayment' }
  | { type: 'takeBackPayment' }
  | { type: 'otherTokens' }
  | { type: 'addToken'; token: string }
  | { type: 'hideToken'; contract: string }
  | { type: 'permissions' }
  | { type: 'prepareRevoke'; id: string }
  | { type: 'confirmRevoke'; id: string; acceptFee?: string }
  | { type: 'changePassword'; password: string; next: string }
  | { type: 'confirmSend'; id: string; acceptFee?: string }
  | { type: 'sweep' }
  | { type: 'addTrustline'; code?: string }
  | { type: 'rotateCourier'; password: string }
  | { type: 'otherCouriers' }
  | { type: 'useCourier'; index: number }
  | { type: 'collectCourier'; index: number }
  | { type: 'depositLimits' }
  | { type: 'listAccounts' }
  | { type: 'scanIncoming' }
  | { type: 'selectAccount'; id: string; password?: string }
  | { type: 'addAccount'; name?: string; password?: string }
  | { type: 'importAccount'; mnemonic: string; password: string; name?: string }
  | { type: 'renameAccount'; id: string; name: string }
  | { type: 'removeAccount'; id: string; password?: string }
  | { type: 'fundFromAccount'; fromId: string; amount: string; password?: string }
  | { type: 'deposit'; code: string; amount: string }
  /** launchpad tokens the courier holds: they are not in its asset list */
  | { type: 'courierLaunchTokens' }
  | { type: 'courierUnlisted' }
  | { type: 'depositLaunch'; token: string; amount: string }
  | { type: 'revealSeed'; password: string; accountId?: string }
  | { type: 'setAutoLock'; minutes: number }
  /** `popupIn`: the window to show the popup in, once the panel it was chosen in is closed */
  | { type: 'setOpenAs'; as: OpenAs; popupIn?: number }
  | { type: 'history' }
  | { type: 'quoteSwap'; from: string; to: string; amount: string; slippageBps: number }
  | { type: 'confirmSwap'; id: string; acknowledged: boolean; acceptFee?: string }
  | { type: 'getSlippage' }
  | { type: 'setSlippage'; bps: number }
  | { type: 'dappGet'; id: string }
  | { type: 'dappPrepare'; id: string }
  | { type: 'dappDecide'; id: string; approve: boolean; acceptFee?: string }
  | { type: 'listSites' }
  | { type: 'removeSite'; origin: string }
  | { type: 'nfts' }
  /** NFTs on the courier (G) address */
  | { type: 'courierNfts' }
  | { type: 'moveCourierNft'; contract: string; tokenId: number; name?: string }
  | { type: 'addNftCollection'; contract: string }
  | { type: 'removeNftCollection'; contract: string }
  | { type: 'mintDemoNft'; acceptFee?: string }
  | { type: 'txFee'; hash: string }
  | { type: 'prepareNftSend'; contract: string; tokenId: number; to: string; name?: string }
  | { type: 'confirmNftSend'; id: string; acceptFee?: string }
  | { type: 'market' }
  | { type: 'nftTokenUri'; contract: string; tokenId: number }
  | ({ type: 'prepareMarket' } & MarketAction)
  | { type: 'confirmMarket'; id: string; acceptFee?: string }
  | { type: 'launchpad' }
  | { type: 'launchDetail'; token: string }
  | { type: 'launchHolders'; token: string }
  | { type: 'launchQuote'; token: string; side: 'buy' | 'sell'; amount: string }
  | { type: 'launchSymbol'; symbol: string }
  | ({ type: 'prepareLaunch' } & LaunchAction)
  | { type: 'confirmLaunch'; id: string; acceptFee?: string }
  | { type: 'defi' }
  | { type: 'defiMine' }
  | { type: 'defiDays'; pool?: string }
  | { type: 'defiHistory'; pool: string; days: number }
  | { type: 'defiDepth'; pool: string }
  | { type: 'seen'; page: SeenPage }
  | ({ type: 'prepareDefi' } & DefiAction)
  | { type: 'confirmDefi'; id: string; acceptFee?: string }
  | { type: 'listContacts' }
  | { type: 'saveContact'; id?: string; name: string; address: string; memo?: string; memoType?: 'text' | 'id' }
  | { type: 'removeContact'; id: string }
  | { type: 'resetWallet'; password: string };

/** What a page can do about an error: ask for a memo, offer a trustline on the courier, or show a payment that stopped halfway. */
export interface ErrorDetail {
  /** the address wants a memo: its owner says so ('required'), or its other payments show it ('likely') */
  memo?: 'required' | 'likely';
  /** the asset the courier needs a trustline for */
  line?: string;
  /** the money left the vault and is on the courier */
  waiting?: true;
}
export type CallError = Error & { detail?: ErrorDetail };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string; feeUp?: { fee: string; limit: string }; needPassword?: boolean; detail?: ErrorDetail };

/**
 * Sends a request to the wallet. `passive` marks automatic refreshes (balances every
 * 20 s): they do not count as activity, so they never keep the wallet unlocked.
 */
export async function call<T>(req: Request, opts: { passive?: boolean } = {}): Promise<T> {
  const enough = SENDS.has(req.type) ? sayWhenSlow(req.type === 'rotationConfirm') : () => undefined;
  const res = (await chrome.runtime.sendMessage(opts.passive ? { ...req, passive: true } : req).finally(enough)) as Reply<T> | undefined;
  if (!res) throw new Error('the wallet service did not answer, try again');
  if (!res.ok) {
    // The network fee went above what was approved, and nothing was signed. Tell the
    // user what it would cost now; if they still want to go ahead, send it with that fee.
    if (res.feeUp && FEE_UP_TYPES.has(req.type)) {
      if (await askFeeUp(res.feeUp.fee, res.feeUp.limit)) return call<T>({ ...req, acceptFee: res.feeUp.fee } as Request);
      throw new Error('cancelled: the network fee went up and you chose not to pay it');
    }
    // The action needs a seed that is still sealed (another seed's account): ask for the password once.
    if (res.needPassword && !('password' in req && (req as { password?: string }).password)) {
      const password = await askPassword();
      if (password) return call<T>({ ...req, password } as Request, opts);
      throw new Error('cancelled');
    }
    throw Object.assign(new Error(res.error), { detail: res.detail });
  }
  return res.data;
}

/** Requests that send a transaction of the vault. */
const SENDS = new Set<Request['type']>(['confirmSend', 'confirmSwap', 'confirmMarket', 'confirmLaunch', 'confirmDefi', 'confirmNftSend', 'createVault', 'rotationConfirm', 'mintDemoNft', 'confirmRevoke']);
const FEE_UP_TYPES = new Set<Request['type']>([...SENDS, 'dappDecide']);

/** Says so at the foot of the page when the network takes its time with a transaction. Returns what takes the note away. */
function sayWhenSlow(keyChange: boolean): () => void {
  const note = document.createElement('p');
  note.setAttribute('role', 'status');
  note.className = 'fixed inset-x-4 bottom-4 z-[90] mx-auto max-w-md rounded-xl border border-warn/40 bg-card px-4 py-3 text-[13px] leading-relaxed text-warn shadow-2xl';
  const timer = setTimeout(() => {
    document.body.append(note);
    note.textContent = keyChange
      ? 'Changing the key takes several transactions, up to a minute or two. Keep both papers and leave STEQ open.'
      : 'The network is taking its time. STEQ waits until it has decided, about a minute at most. Do not send it again.';
  }, 20_000);
  return () => {
    clearTimeout(timer);
    note.remove();
  };
}

const xlm = (stroops: string) => {
  const s = BigInt(stroops);
  return `${s / 10_000_000n}.${(s % 10_000_000n).toString().padStart(7, '0')}`;
};

/** A small password dialog over the page. Resolves the password, or null when cancelled. */
function askPassword(): Promise<string | null> {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';
    const form = document.createElement('form');
    form.className = 'flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-line bg-card p-5 text-ink';
    const title = document.createElement('p');
    title.className = 'text-[15px] font-semibold';
    title.textContent = 'Enter your wallet password';
    const body = document.createElement('p');
    body.className = 'text-[13px] text-soft';
    body.textContent = 'Only the account in use stays open while STEQ is unlocked. To use this account, STEQ opens its seed with your password.';
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'current-password';
    input.setAttribute('aria-label', 'Wallet password');
    input.className = 'min-h-10 w-full rounded-xl border border-line bg-bg px-3 text-[14px] text-ink outline-none focus:border-accent';
    const row = document.createElement('div');
    row.className = 'flex gap-2 pt-1';
    const done = (v: string | null) => {
      wrap.remove();
      resolve(v);
    };
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.className = 'min-h-10 flex-1 rounded-xl border border-line px-3 text-sm text-ink';
    cancel.onclick = () => done(null);
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.textContent = 'Unlock account';
    ok.className = 'min-h-10 flex-1 rounded-xl bg-accent px-3 text-sm font-semibold text-bg';
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value) done(input.value);
    };
    row.append(cancel, ok);
    form.append(title, body, input, row);
    wrap.append(form);
    document.body.append(wrap);
    input.focus();
  });
}

/** A small dialog over the page: the fee went up, pay it or cancel. Resolves true to pay. */
function askFeeUp(fee: string, limit: string): Promise<boolean> {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';
    const box = document.createElement('div');
    box.className = 'flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-line bg-card p-5 text-ink';
    const title = document.createElement('p');
    title.className = 'text-[15px] font-semibold';
    title.textContent = 'The network fee went up';
    const body = document.createElement('p');
    body.className = 'text-[13px] text-soft';
    body.textContent = `Nothing was sent. You approved a network fee of up to ${xlm(limit)} XLM; the network now needs up to ${xlm(fee)} XLM. Your courier pays it, and the actual fee is usually lower. Send anyway?`;
    const row = document.createElement('div');
    row.className = 'flex gap-2 pt-1';
    const mk = (label: string, primary: boolean, value: boolean) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.className = primary
        ? 'min-h-10 flex-1 rounded-xl bg-accent px-3 text-sm font-semibold text-bg'
        : 'min-h-10 flex-1 rounded-xl border border-line px-3 text-sm text-ink';
      b.onclick = () => {
        wrap.remove();
        resolve(value);
      };
      return b;
    };
    row.append(mk('Cancel', false, false), mk(`Pay up to ${xlm(fee)} XLM`, true, true));
    box.append(title, body, row);
    wrap.append(box);
    document.body.append(wrap);
    (row.lastChild as HTMLButtonElement).focus();
  });
}
