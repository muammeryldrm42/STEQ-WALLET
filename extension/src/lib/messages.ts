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
  /** network fee actually charged, in XLM */
  fee?: string;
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
  /** which recovery phrase the account comes from (accounts with the same value share one phrase) */
  seedId?: string;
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
  /** why the collection looks like spam or a scam, or null */
  spam?: string | null;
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
  | { type: 'rotationConfirm'; id: string; password: string; acceptFee?: string }
  | { type: 'adoptVault'; address: string }
  | { type: 'importWallet'; mnemonic: string; password: string }
  | { type: 'unlock'; password: string }
  | { type: 'lock' }
  | { type: 'setNetwork'; network: NetworkName }
  | { type: 'overview' }
  | { type: 'fundTestnet' }
  | { type: 'createVault'; acceptFee?: string }
  | { type: 'prepareSend'; code: string; to: string; amount: string }
  | { type: 'confirmSend'; id: string; acceptFee?: string }
  | { type: 'sweep' }
  | { type: 'addTrustline' }
  | { type: 'rotateCourier' }
  | { type: 'findCourier' }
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
  | { type: 'revealSeed'; password: string; accountId?: string }
  | { type: 'setAutoLock'; minutes: number }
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
  | { type: 'listContacts' }
  | { type: 'saveContact'; id?: string; name: string; address: string }
  | { type: 'removeContact'; id: string }
  | { type: 'resetWallet'; password: string };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string; feeUp?: { fee: string; limit: string }; needPassword?: boolean };

/**
 * Sends a request to the wallet. `passive` marks automatic refreshes (balances every
 * 20 s): they do not count as activity, so they never keep the wallet unlocked.
 */
export async function call<T>(req: Request, opts: { passive?: boolean } = {}): Promise<T> {
  const res = (await chrome.runtime.sendMessage(opts.passive ? { ...req, passive: true } : req)) as Reply<T> | undefined;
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
    throw new Error(res.error);
  }
  return res.data;
}

const FEE_UP_TYPES = new Set<Request['type']>(['confirmSend', 'confirmSwap', 'confirmMarket', 'confirmNftSend', 'createVault', 'rotationConfirm', 'dappDecide', 'mintDemoNft']);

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
