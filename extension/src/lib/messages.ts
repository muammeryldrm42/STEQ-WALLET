// Typed messages between the UI pages and the background service worker.
// Secrets never travel in these messages except the seed phrase itself, and
// only in the two moments the user must see it: creation and an explicit,
// password-protected reveal.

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
  kind: 'send' | 'swap' | 'deploy' | 'sweep' | 'trustline' | 'courier' | 'receive' | 'dapp';
  hash: string;
  summary: string;
  ok: boolean;
  /** incoming transfers: which of our addresses received it */
  to?: 'vault' | 'courier';
  /** incoming transfers that look like spam or address poisoning */
  warning?: string;
}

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
}

export interface AccountSummary {
  id: string;
  name: string;
  imported: boolean;
  active: boolean;
  vault: string | null;
  xlm: string | null; // vault + courier XLM on the current network
}

export interface Overview {
  vault: string;
  deployed: boolean;
  courier: string;
  courierXlm: string | null; // null = courier account not created yet
  courierFunded: boolean;
  courierNeedsXlm: string; // XLM needed to cover reserve and fees
  assets: AssetBalance[];
  courierAssets: { code: string; amount: string }[];
  totalUsd: number | null;
  /** vault + courier, per asset, and in USD */
  totals: { code: string; amount: string; usd: number | null }[];
  totalUsdAll: number | null;
  pricesFrom: string | null;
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
}

/** What the approval window shows for a website's request. */
export interface DappApproval {
  id: string;
  origin: string;
  method: 'connect' | 'signTransaction' | 'signAuthEntry' | 'signMessage';
  network: NetworkName;
  vault: string;
  /** decoded calls the vault would authorize */
  calls: string[];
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
}
export interface NftList {
  collections: NftCollection[];
  scanError: boolean;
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
}
export interface RotationResult {
  vault: string;
  hash: string;
  movedXlm: string;
  courier: string;
  oldCourier: string;
  /** what is still on the old courier (controlled by the old words), or null when it was closed */
  leftover: string | null;  /** the vault was recorded in the vault directory under the new key */
  registered: boolean;
}

export interface Contact {
  id: string;
  name: string;
  address: string;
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
  | { type: 'rotationStart' }
  | { type: 'rotationPreview'; id: string }
  | { type: 'rotationConfirm'; id: string; password: string }
  | { type: 'adoptVault'; address: string }
  | { type: 'importWallet'; mnemonic: string; password: string }
  | { type: 'unlock'; password: string }
  | { type: 'lock' }
  | { type: 'setNetwork'; network: NetworkName }
  | { type: 'overview' }
  | { type: 'fundTestnet' }
  | { type: 'createVault' }
  | { type: 'prepareSend'; code: string; to: string; amount: string }
  | { type: 'confirmSend'; id: string }
  | { type: 'sweep' }
  | { type: 'addTrustline' }
  | { type: 'rotateCourier' }
  | { type: 'findCourier' }
  | { type: 'depositLimits' }
  | { type: 'listAccounts' }
  | { type: 'scanIncoming' }
  | { type: 'selectAccount'; id: string }
  | { type: 'addAccount'; name?: string }
  | { type: 'importAccount'; mnemonic: string; password: string; name?: string }
  | { type: 'renameAccount'; id: string; name: string }
  | { type: 'removeAccount'; id: string }
  | { type: 'fundFromAccount'; fromId: string; amount: string }
  | { type: 'deposit'; code: string; amount: string }
  | { type: 'revealSeed'; password: string }
  | { type: 'setAutoLock'; minutes: number }
  | { type: 'history' }
  | { type: 'quoteSwap'; from: string; to: string; amount: string; slippageBps: number }
  | { type: 'confirmSwap'; id: string; acknowledged: boolean }
  | { type: 'getSlippage' }
  | { type: 'setSlippage'; bps: number }
  | { type: 'dappGet'; id: string }
  | { type: 'dappPrepare'; id: string }
  | { type: 'dappDecide'; id: string; approve: boolean }
  | { type: 'listSites' }
  | { type: 'removeSite'; origin: string }
  | { type: 'nfts' }
  | { type: 'addNftCollection'; contract: string }
  | { type: 'removeNftCollection'; contract: string }
  | { type: 'mintDemoNft' }
  | { type: 'prepareNftSend'; contract: string; tokenId: number; to: string; name?: string }
  | { type: 'confirmNftSend'; id: string }
  | { type: 'market' }
  | { type: 'nftTokenUri'; contract: string; tokenId: number }
  | ({ type: 'prepareMarket' } & MarketAction)
  | { type: 'confirmMarket'; id: string }
  | { type: 'listContacts' }
  | { type: 'saveContact'; id?: string; name: string; address: string }
  | { type: 'removeContact'; id: string }
  | { type: 'resetWallet'; password: string };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export async function call<T>(req: Request): Promise<T> {
  const res = (await chrome.runtime.sendMessage(req)) as Reply<T> | undefined;
  if (!res) throw new Error('the wallet service did not answer, try again');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
