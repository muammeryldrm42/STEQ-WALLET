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
}

export interface HistoryItem {
  at: number;
  kind: 'send' | 'deploy' | 'sweep' | 'trustline' | 'courier';
  hash: string;
  summary: string;
  ok: boolean;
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
}

export type Request =
  | { type: 'state' }
  | { type: 'newMnemonic' }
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
  | { type: 'revealSeed'; password: string }
  | { type: 'setAutoLock'; minutes: number }
  | { type: 'history' }
  | { type: 'resetWallet'; password: string };

export type Reply<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

export async function call<T>(req: Request): Promise<T> {
  const res = (await chrome.runtime.sendMessage(req)) as Reply<T> | undefined;
  if (!res) throw new Error('the wallet service did not answer, try again');
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
