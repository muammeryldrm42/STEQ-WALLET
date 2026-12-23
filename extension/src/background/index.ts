// STEQ background service worker.
//
// The only place that ever holds key material. UI pages send requests
// (see lib/messages.ts) and get results back; signing happens here.
//
// Storage:
//   chrome.storage.local    encrypted seed (Argon2id + AES-GCM), public settings
//   chrome.storage.session  the active account's seed phrase while unlocked, encrypted
//                           with a non-exportable session key kept in IndexedDB (memory only)

// @ts-expect-error JS module without types
import { generateMnemonic, isValidMnemonic, normalizeMnemonic, seedFromMnemonic, courierKeypair, vaultKeys } from '../../../core/keys.mjs';
// @ts-expect-error JS module without types
import { seal, open, MIN_PASSWORD_LENGTH } from '../../../core/crypto-box.mjs';
import { FeeTooHighError, HIGH_FEE_STROOPS, TESTNET_FEE_CAP_STROOPS } from '../../../core/fees.mjs';
// @ts-expect-error JS module without types
import { chargedFee, connect, errorText, feeOf, friendbot, isMissing, lookUp, networkConfig, NotTakenError, rememberFee, UndecidedError } from '../../../core/network.mjs';
// @ts-expect-error JS module without types
import * as w from '../../../core/wallet.mjs';
// @ts-expect-error JS module without types
import { approvalEvents, findApprovals, openPermissions, permissionLeft, revokeCall, untilText } from '../../../core/approvals.mjs';
// @ts-expect-error JS module without types
import { otherBalances, tokenContract, tokenInfo, unlistedAssets } from '../../../core/unlisted.mjs';
// @ts-expect-error JS module without types
import { ForgottenError, looksLikeService, memoRequired, PAYMENT_FEE_STROOPS, payWithMemo, readMemo, readRecipient, RefusedError, settled } from '../../../core/exchange.mjs';
// @ts-expect-error JS module without types
import { checkContract } from '../../../core/recipients.mjs';
// @ts-expect-error JS module without types
import { rentTimes } from '../../../core/testnet.mjs';
// @ts-expect-error JS module without types
import { COURIER_WINDOW, COURIER_WORTH_STROOPS, latestCourier, readCouriers, spareXlm } from '../../../core/couriers.mjs';
import { bytesToHex } from '@noble/hashes/utils.js';
import { accountBalances, recentPayments, spotUsd, wentThrough } from '../lib/market';
import type { CourierNft, RotationEnd, RotationResult, DappApproval, ErrorDetail, HistoryItem, LaunchPool, LaunchTrade, MarketPreview, NetworkName, OtherCourier, OtherToken, Overview, Reply, Request, SendPreview, SpendingPermission, SwapPreview, WaitingPayment, WalletState, SeenPage } from '../lib/messages';
import { COURIER_MIN_XLM, FACTORY } from '../lib/config';
import { AQUARIUS_ERRORS, AQUARIUS_ROUTERS, aquariusLine, defiDays, defiDepth, defiHistory, defiPage, planDefi, rememberPool, type DefiContext, type DefiPlan } from './defi';
// @ts-expect-error JS module without types
import { pastLedger } from '../../../core/aquarius.mjs';
import { Address, Keypair, StrKey, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
// @ts-expect-error JS module without types
import { decodeInvocation, isForNetwork, matchesExpectedCalls, preimageBody, signVaultMessage, signVaultPreimage } from '../../../core/steq-core.mjs';
// @ts-expect-error plain JS module shared with the scripts
import { hasProse, leaving, oneLine, showArg, showMessage, whyNot } from '../../../core/site-request.mjs';

interface Meta {
  network: NetworkName;
  courierIndex: Record<NetworkName, number>;
  vault: Record<NetworkName, string | null>;
  autoLockMin: number;
  sentTo: Record<NetworkName, string[]>;
  history: Record<NetworkName, HistoryItem[]>;
  failed: { count: number; until: number };
  slippageBps: number;
  // Accounts. The top-level courierIndex / vault / history above always hold the
  // ACTIVE account's values; the other accounts keep theirs in this list.
  accounts: Account[];
  activeAccount: string;
  /** Address book. Addresses are the same on every network, so the list is shared. */
  contacts: Contact[];
  /** NFT contracts the user added, per network */
  nftCollections: Record<NetworkName, string[]>;
  /** tokens STEQ does not list that the user added by hand, and ones the user does not want to see */
  otherTokens?: Partial<Record<NetworkName, TokenInfo[]>>;
  hiddenTokens?: Partial<Record<NetworkName, string[]>>;
  /** Signature scheme the cached vault addresses belong to. Missing on wallets from STEQ 0.3 and earlier (ML-DSA-65). */
  vaultScheme?: string;
  /** ML-DSA-65 vaults remembered from before the switch to ML-DSA-87 (STEQ 0.4), for reference. */
  legacyVaults?: { account: string; network: NetworkName; vault: string }[];
  /** Public courier addresses last used by each account, so locked seeds can still show balances. */
  courierOf?: Record<string, Partial<Record<NetworkName, string>>>;
  /**
   * The first courier address (G..., public, SEP-0005 index 0) of each seed, by seed id.
   * Used to spot a seed that is imported twice without opening any other seed.
   */
  seedAddr?: Record<string, string>;
  /** The words new accounts come from (see mainSeedOf), once they are not the first ones any more. */
  mainSeed?: string;
  /** Transactions that left this wallet and are not decided yet, noted before they went. */
  sending?: Sending[];
  /** A change of vault key that was started and is not finished. */
  rotating?: Rotating | null;
  /** How the last key change ended, until the user has seen it. */
  rotated?: RotationEnd | null;
  /** The key change (its id, never its words) whose new words are on the screen, so that the user hears of it if it stops there. */
  newWordsShown?: string | null;
}

interface Contact {
  id: string;
  name: string;
  address: string;
  /** for an exchange: the memo that goes with the address */
  memo?: string;
  memoType?: 'text' | 'id';
}

/** What a token's own contract says about it. */
interface TokenInfo {
  contract: string;
  code: string;
  name: string;
  decimals: number;
  /** the issuer of a classic asset, else null */
  issuer: string | null;
  /** a launchpad token: shown by the launchpad screens, not as a stranger */
  launch?: boolean;
}

interface Account {
  id: string;
  name: string;
  seedId: string; // 'primary' or the id of an imported seed
  index: number; // ML-DSA key index; courier keys start at index * 1000 (SEP-0005)
  courierIndex: Record<NetworkName, number>;
  vault: Record<NetworkName, string | null>;
  history: Record<NetworkName, HistoryItem[]>;
}

interface Sending {
  id: string;
  network: NetworkName;
  /** the account that sent it: the history entry belongs there, whichever one is open by then */
  accountId: string;
  courier: string;
  hash: string;
  /** the last ledger that can still take it */
  last: number;
  at: number;
  kind: HistoryItem['kind'];
  summary: string;
  /** a recipient to remember once it has gone through */
  to?: string;
  /** what the courier has to pay on once the money has reached it */
  onward?: Omit<Waiting, 'after' | 'sent'>;
}

interface Rotating {
  network: NetworkName;
  accountId: string;
  vault: string;
  /** the new words, sealed in the key stores before anything is sent, and the vault key they give (hex) */
  seedId: string;
  newKey: string;
  /** where the courier came from that is emptied at the end */
  oldSeedId: string;
  oldIndex: number;
  oldCourierIndex: number;
  /** the vaults this account had on both networks: one of them stays with the old words */
  known?: Record<NetworkName, string | null>;
  /** the transaction that changes the key, once it is about to leave */
  hash?: string;
  last?: number;
}

const PRIMARY = 'primary';
/** Vault keys are ML-DSA-87 since STEQ 0.4 (ML-DSA-65 before). */
const VAULT_SCHEME = 'ml-dsa-87';
const COURIER_STRIDE = 1000;

const DEFAULT_META: Meta = {
  network: 'testnet',
  courierIndex: { testnet: 0, mainnet: 0 },
  vault: { testnet: null, mainnet: null },
  autoLockMin: 15,
  sentTo: { testnet: [], mainnet: [] },
  history: { testnet: [], mainnet: [] },
  failed: { count: 0, until: 0 },
  slippageBps: 50,
  accounts: [],
  activeAccount: 'a0',
  contacts: [],
  nftCollections: { mainnet: [], testnet: [] },
  vaultScheme: VAULT_SCHEME,
};

// ---------- storage ----------

async function getMeta(): Promise<Meta> {
  const { meta } = await chrome.storage.local.get('meta');
  const m: Meta = { ...DEFAULT_META, ...(meta ?? {}) };
  if (!m.accounts.length) {
    // Wallets created before multi-account support become "Account 1".
    m.accounts = [{ id: 'a0', name: 'Account 1', seedId: PRIMARY, index: 0, courierIndex: m.courierIndex, vault: m.vault, history: m.history }];
    m.activeAccount = 'a0';
  }
  if (meta && (meta as Partial<Meta>).vaultScheme !== VAULT_SCHEME) {
    // Updated from STEQ 0.3 or earlier: the cached vault addresses are ML-DSA-65
    // vaults, which this version's ML-DSA-87 keys cannot sign for. Forget them so
    // the ML-DSA-87 vault is computed again, and remember the old ones.
    const legacy = [...(m.legacyVaults ?? [])];
    for (const a of accountsSynced(m)) {
      for (const network of ['testnet', 'mainnet'] as NetworkName[]) {
        const v = a.vault?.[network];
        if (v) legacy.push({ account: a.name, network, vault: v });
      }
    }
    const empty = { testnet: null, mainnet: null };
    m.accounts = m.accounts.map((a) => ({ ...a, vault: { ...empty } }));
    m.vault = { ...empty };
    m.legacyVaults = legacy;
    m.vaultScheme = VAULT_SCHEME;
    await chrome.storage.local.set({ meta: m });
  }
  return m;
}

function activeAccount(meta: Meta): Account {
  return meta.accounts.find((a) => a.id === meta.activeAccount) ?? meta.accounts[0];
}

/** The account list with the active account's live values filled in. */
function accountsSynced(meta: Meta): Account[] {
  return meta.accounts.map((a) => (a.id === meta.activeAccount ? { ...a, courierIndex: meta.courierIndex, vault: meta.vault, history: meta.history } : a));
}

// Settings are written one at a time: each write reads the latest settings and
// applies only its own fields. Without this queue, two requests running at once (for
// example the balance refresh and an account import) could each read the settings,
// and the later write would undo the earlier one.
let metaQueue: Promise<unknown> = Promise.resolve();
function setMeta(patch: Partial<Meta>): Promise<Meta> {
  return changeMeta(() => patch);
}
/** The same, for a change that depends on the settings at the moment it is written (null leaves them as they are). */
function changeMeta(change: (now: Meta) => Partial<Meta> | null): Promise<Meta> {
  const run = metaQueue.then(async () => {
    const now = await getMeta();
    const patch = change(now);
    if (!patch) return now;
    const meta = { ...now, ...patch };
    await chrome.storage.local.set({ meta });
    return meta;
  });
  metaQueue = run.catch(() => undefined);
  return run;
}

/** The settings with some values of one account changed. The open account keeps its values at the top level. Null when it is gone. */
function accountPatch(now: Meta, id: string, change: (a: Account) => Partial<Account>): Partial<Meta> | null {
  const a = accountsSynced(now).find((x) => x.id === id);
  if (!a) return null;
  const next = { ...a, ...change(a) };
  return { accounts: now.accounts.map((x) => (x.id === id ? next : x)), ...(now.activeAccount === id && { courierIndex: next.courierIndex, vault: next.vault, history: next.history }) };
}

/** The settings with another account open. */
function opened(now: Meta, id: string): Partial<Meta> {
  const accounts = accountsSynced(now);
  const next = accounts.find((a) => a.id === id)!;
  return { accounts, activeAccount: next.id, courierIndex: next.courierIndex, vault: next.vault, history: next.history };
}

/**
 * The words new accounts come from. The first account's to begin with; after a change of vault key the new words,
 * because the old ones may have leaked or been thrown away.
 */
function mainSeedOf(meta: Meta): string {
  return meta.mainSeed ?? meta.accounts.find((a) => a.id === 'a0')?.seedId ?? PRIMARY;
}

async function hasWallet(): Promise<boolean> {
  const { keystore } = await chrome.storage.local.get('keystore');
  return Boolean(keystore);
}

// The unlocked session survives service worker restarts without a new unlock (see
// below). A cached copy of the derived seed is kept in this worker's memory and is
// overwritten with zeros when it is no longer needed.
const cachedSeeds = new Map<string, Uint8Array>();

// ---------- the unlocked session ----------
//
// While the wallet is unlocked, the recovery words of the account in use stay in
// chrome.storage.session (memory only, extension pages only), but never as plain
// text: they are encrypted with AES-256-GCM under a key that is made at unlock,
// cannot be exported, and is kept in IndexedDB. Only the seed of the active account
// is decrypted; other imported seeds stay in their password-sealed key stores until
// the password is entered again. Locking deletes the key, the session and the
// derived seeds (overwritten with zeros first). This shortens how long recovery
// words exist in usable form; code running inside the extension could still use
// the session, so it is an extra layer, not a wall.

const SESSION_DB = 'steq-session';
let sessionKeyMemo: CryptoKey | null = null;

function sessionDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(SESSION_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('k');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await sessionDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = op(db.transaction('k', mode).objectStore('k'));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** The session key, or a fresh one with `fresh` (made at unlock, replacing any old one). */
async function sessionKey(fresh = false): Promise<CryptoKey | null> {
  if (fresh) {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idb('readwrite', (s) => s.put(key, 'session'));
    sessionKeyMemo = key;
    return key;
  }
  if (!sessionKeyMemo) sessionKeyMemo = (await idb<CryptoKey | undefined>('readonly', (s) => s.get('session'))) ?? null;
  return sessionKeyMemo;
}

type Sealed = Record<string, { iv: string; ct: string }>;
const toB64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sealedPhrases(): Promise<Sealed> {
  return (((await chrome.storage.session.get('sealed')).sealed as Sealed | undefined) ?? {}) as Sealed;
}

/** Binds a sealed phrase to this session and to its seed (AES-GCM additional data). */
async function phraseAad(seedId: string): Promise<Uint8Array<ArrayBuffer>> {
  const { sessionId } = await chrome.storage.session.get('sessionId');
  return new TextEncoder().encode(`steq-session/v1:${String(sessionId ?? '')}:${seedId}`);
}

/** Keeps `phrase` for this session, encrypted with the session key. */
async function storePhrase(seedId: string, phrase: string) {
  const key = await sessionKey();
  if (!key) throw new Error('wallet is locked');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: await phraseAad(seedId) }, key, new TextEncoder().encode(phrase)),
  );
  await chrome.storage.session.set({ sealed: { ...(await sealedPhrases()), [seedId]: { iv: toB64(iv), ct: toB64(ct) } } });
  await rememberSeedAddress(seedId, phrase);
}

/** The first courier address of a phrase: public, so it can identify a seed without storing anything secret. */
function seedAddress(phrase: string): string {
  const s = seedFromMnemonic(phrase) as Uint8Array;
  try {
    return courierKeypair(s, 0).publicKey() as string;
  } finally {
    s.fill(0);
  }
}

async function rememberSeedAddress(seedId: string, phrase: string, known?: string) {
  const meta = await getMeta();
  if (meta.seedAddr?.[seedId]) return;
  await setMeta({ seedAddr: { ...(meta.seedAddr ?? {}), [seedId]: known ?? seedAddress(phrase) } });
}

/** The phrase of `seedId` if it is open in this session, else null. */
async function readPhrase(seedId: string): Promise<string | null> {
  const box = (await sealedPhrases())[seedId];
  const key = box && (await sessionKey());
  if (!box || !key) return null;
  try {
    return new TextDecoder().decode(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv), additionalData: await phraseAad(seedId) }, key, fromB64(box.ct)),
    );
  } catch {
    return null;
  }
}

/**
 * True while the session is open. Besides the auto-lock alarm (which can fire late,
 * for example after the computer sleeps), the session checks its own last-activity
 * time: once it is older than the auto-lock setting, the wallet locks right here.
 */
async function isUnlocked(): Promise<boolean> {
  const { unlocked, lastActivity } = await chrome.storage.session.get(['unlocked', 'lastActivity']);
  if (!unlocked || !(await sessionKey())) return false;
  const { autoLockMin } = await getMeta();
  if (typeof lastActivity !== 'number' || Date.now() - lastActivity > autoLockMin * 60_000) {
    await lock();
    return false;
  }
  return true;
}

/** Starts an unlocked session holding only `seedId`'s phrase. */
async function startSession(seedId: string, phrase: string) {
  forgetSeeds();
  await chrome.storage.session.clear();
  await sessionKey(true);
  await chrome.storage.session.set({ sessionId: crypto.randomUUID(), lastActivity: Date.now() });
  await storePhrase(seedId, phrase);
  await chrome.storage.session.set({ unlocked: true });
}

/** Overwrites derived seeds with zeros and forgets them (all, or all but `keep`). */
function forgetSeeds(keep: string[] = []) {
  for (const [id, s] of cachedSeeds) {
    if (keep.includes(id)) continue;
    s.fill(0);
    cachedSeeds.delete(id);
  }
}

/** Keeps only these seeds open: the rest go back to their sealed key stores. A key change needs both of its seeds until it is finished. */
async function keepOnlySeeds(ids: string[]) {
  const { rotating } = await getMeta();
  const seedIds = [...ids, ...(rotating ? [rotating.seedId, rotating.oldSeedId] : [])];
  const sealed = await sealedPhrases();
  const kept: Sealed = {};
  for (const id of seedIds) if (sealed[id]) kept[id] = sealed[id];
  await chrome.storage.session.set({ sealed: kept });
  forgetSeeds(seedIds);
}

/** Thrown when an action needs a seed that is not open: the UI asks for the password and retries. */
class PasswordNeededError extends Error {
  constructor() {
    super('enter your wallet password to use this account');
    this.name = 'PasswordNeededError';
  }
}

/** Opens one seed with the wallet password (attempt-limited like the lock screen). */
async function unlockSeed(seedId: string, password: string): Promise<string> {
  const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
  const primary = await checkPassword(keystore, password);
  if (seedId === PRIMARY) return primary;
  const box = ((extraKeystores ?? {}) as Record<string, unknown>)[seedId];
  if (!box) throw new Error('the words of this account are not in this browser any more. Bring it back with Add account, Import a seed phrase');
  return (await open(box, password)) as string;
}

async function phraseFor(seedId: string): Promise<string> {
  if (!(await isUnlocked())) throw new Error('wallet is locked');
  const phrase = await readPhrase(seedId);
  if (phrase) return phrase;
  if (await isUnlocked()) throw new PasswordNeededError();
  throw new Error('wallet is locked');
}

async function seedFor(seedId: string): Promise<Uint8Array> {
  const hit = cachedSeeds.get(seedId);
  if (hit && (await isUnlocked())) return hit;
  const s = seedFromMnemonic(await phraseFor(seedId)) as Uint8Array;
  cachedSeeds.set(seedId, s);
  return s;
}

/** Seed of the active account. */
async function seed(): Promise<Uint8Array> {
  return seedFor(activeAccount(await getMeta()).seedId);
}

/**
 * Adds the next account of an open seed and opens it. The lowest free number, so that adding a removed account again
 * brings back the same vault; numbers whose vault answers to other words by now are passed over.
 */
async function openNewAccount(seedId: string, name: string | undefined, fallback: string): Promise<string> {
  const { network, accounts } = await getMeta();
  const used = new Set(accounts.filter((a) => a.seedId === seedId).map((a) => a.index));
  const free = Array.from({ length: used.size + 10 }, (_, i) => i).filter((i) => !used.has(i));
  const s = await seedFor(seedId);
  const states = (await net(network)
    .then(({ server, cfg }) => w.vaultStates(server, cfg, FACTORY[network], free.map((i) => (vaultKeys(s, i) as { publicKey: Uint8Array }).publicKey)))
    .catch(() => [])) as { state: string }[]; // nobody answers: the lowest free one then
  const index = free.find((_, k) => states[k]?.state !== 'moved') ?? free[0];
  const acct: Account = {
    id: `a${Date.now().toString(36)}`,
    name: (name ?? '').trim().slice(0, 24) || fallback,
    seedId,
    index,
    courierIndex: { testnet: 0, mainnet: 0 },
    vault: { testnet: null, mainnet: null },
    history: { testnet: [], mainnet: [] },
  };
  pending.clear();
  await changeMeta((now) => opened({ ...now, accounts: [...accountsSynced(now), acct] }, acct.id));
  await keepOnlySeeds([seedId]);
  return acct.id;
}

/** Courier key number i of the active account. */
async function courierAt(i: number) {
  const acct = activeAccount(await getMeta());
  return courierKeypair(await seedFor(acct.seedId), acct.index * COURIER_STRIDE + i);
}

/**
 * The couriers of one account of some words that exist on the ledger, numbered from `from` up (20 per request).
 * Rotations leave no gaps, so the first one ends the search, unless couriers up to `upTo` are known to have been used.
 */
async function couriersOf(network: NetworkName, seedId: string, account: number, from = 0, upTo = 0): Promise<Courier[]> {
  const s = await seedFor(seedId);
  const { server } = await net(network);
  const out: Courier[] = [];
  for (let first = from; first < COURIER_STRIDE; first += COURIER_WINDOW) {
    const addresses = Array.from({ length: COURIER_WINDOW }, (_, i) => courierKeypair(s, account * COURIER_STRIDE + first + i).publicKey() as string);
    const found = (await readCouriers(server, addresses, first)) as Courier[];
    out.push(...found);
    if (found.at(-1)?.index !== first + COURIER_WINDOW - 1 && first + COURIER_WINDOW > upTo) break;
  }
  return out;
}

/** The same for the active account. */
async function couriersOnLedger(network: NetworkName, from = 0): Promise<Courier[]> {
  const acct = activeAccount(await getMeta());
  return couriersOf(network, acct.seedId, acct.index, from);
}
interface Courier {
  index: number;
  address: string;
  balance: bigint;
  subEntries: number;
}

/** Do these words have an account on mainnet? Taken as "no" if the network does not answer within 8 seconds. */
async function usedOnMainnet(phrase: string): Promise<boolean> {
  const s = seedFromMnemonic(phrase) as Uint8Array;
  const addresses = Array.from({ length: COURIER_WINDOW }, (_, i) => courierKeypair(s, i).publicKey() as string);
  s.fill(0);
  const look = net('mainnet').then(({ server }) => readCouriers(server, addresses)).then((found) => (found as Courier[]).length > 0, () => false);
  return Promise.race([look, new Promise<boolean>((r) => setTimeout(() => r(false), 8_000))]);
}

/**
 * Records the courier number of one account, even if another account was opened in the meantime.
 * Nothing is written if that account has other words by now or already moved on from `from`.
 */
async function setCourierNumber(network: NetworkName, acct: Account, from: number, index: number): Promise<boolean> {
  let done = false;
  await changeMeta((now) => {
    const a = accountsSynced(now).find((x) => x.id === acct.id);
    if (!a || a.seedId !== acct.seedId || a.courierIndex[network] !== from) return null;
    done = true;
    return accountPatch(now, a.id, () => ({ courierIndex: { ...a.courierIndex, [network]: index } }));
  });
  return done;
}

/** Records the vault of one account, even if another account was opened in the meantime, unless it has other words by now. */
const setVault = (network: NetworkName, acct: Account, vault: string) =>
  changeMeta((now) => accountPatch(now, acct.id, (a) => (a.seedId === acct.seedId ? { vault: { ...a.vault, [network]: vault } } : {})));

/**
 * Moves the active account on to its latest courier. The number is kept in this browser only: after a
 * reinstall, or when the courier was rotated in another browser, the ledger shows where it went
 * (core/couriers.mjs). Looked up once per unlock, or again if the last look is older than `maxAgeMs`.
 * Returns true when the courier changed; a node that does not answer changes nothing.
 */
async function settleCourier(network: NetworkName, maxAgeMs = Infinity): Promise<boolean> {
  const meta = await getMeta();
  const acct = activeAccount(meta);
  const key = `${network}:${acct.id}:${acct.seedId}`;
  const looks = async () => ((await chrome.storage.session.get('courierLooks')).courierLooks ?? {}) as Record<string, number>;
  const last = (await looks())[key];
  if (last !== undefined && Date.now() - last < maxAgeMs) return false;
  try {
    const current = meta.courierIndex[network];
    const couriers = await couriersOnLedger(network, current);
    let latest = latestCourier(couriers, current) as number;
    if (latest !== current && latestCourier(couriers, current, false) === current) {
      // the current courier still has money: only leave it if these words really have a vault here
      const { server, cfg } = await net(network);
      if (!(await vaultLive(network, server, cfg, await vaultAddress(network)))) latest = current;
    }
    await chrome.storage.session.set({ courierLooks: { ...(await looks()), [key]: Date.now() } });
    return latest !== current && (await setCourierNumber(network, acct, current, latest));
  } catch {
    return false;
  }
}

async function lock() {
  forgetSeeds();
  pending.clear();
  rotations.clear();
  sessionKeyMemo = null;
  await chrome.storage.session.clear(); // the sealed phrases go first: without them the key opens nothing
  await deleteSessionKey();
  await chrome.alarms.clear('autolock');
}

/** Deletes the stored session key, retrying once; a key left behind is removed at the next browser start. */
async function deleteSessionKey() {
  for (let i = 0; i < 2; i++) {
    try {
      await idb('readwrite', (s) => s.delete('session'));
      return;
    } catch {
      /* retry once */
    }
  }
}

/**
 * At browser start and after an extension update there is no open session (session
 * storage is emptied), so a session key still in IndexedDB is a leftover, for example
 * from a crash or a power cut. Remove it.
 */
async function cleanupStaleSession() {
  const { unlocked } = await chrome.storage.session.get('unlocked');
  if (unlocked) return;
  sessionKeyMemo = null;
  await deleteSessionKey();
}

async function touch() {
  const meta = await getMeta();
  if (await isUnlocked()) {
    await chrome.storage.session.set({ lastActivity: Date.now() });
    await chrome.alarms.create('autolock', { delayInMinutes: meta.autoLockMin });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'autolock') void lock();
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  void cleanupStaleSession();
});
chrome.runtime.onStartup.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void cleanupStaleSession();
});

// ---------- keys ----------

async function keysFor(network: NetworkName) {
  const meta = await getMeta();
  const acct = activeAccount(meta);
  const s = await seedFor(acct.seedId);
  const courier = courierKeypair(s, acct.index * COURIER_STRIDE + meta.courierIndex[network]);
  const vk = vaultKeys(s, acct.index) as { publicKey: Uint8Array; secretKey: Uint8Array };
  // remember the public courier address, so the account list can show it while this seed is sealed
  const pub = courier.publicKey() as string;
  if (meta.courierOf?.[acct.id]?.[network] !== pub) {
    await changeMeta((now) => ({ courierOf: { ...now.courierOf, [acct.id]: { ...now.courierOf?.[acct.id], [network]: pub } } }));
  }
  return { meta, acct, courier, vk };
}

async function net(network: NetworkName) {
  return connect(network) as Promise<{ server: unknown; scanner: AnyServer; /** for pages only, see resilient */ reader: AnyServer; cfg: { name: string; explorer: string; passphrase: string } }>;
}

async function vaultAddress(network: NetworkName): Promise<string> {
  const { meta, acct, vk } = await keysFor(network);
  if (meta.vault[network]) return meta.vault[network]!;
  const factory = FACTORY[network];
  if (!factory) throw new Error(`STEQ is not deployed on ${network} yet`);
  const { server, cfg } = await net(network);
  const addr = (await w.vaultAddressOf(server, cfg, factory, vk.publicKey)) as string | undefined;
  if (!addr) throw new Error('could not compute the vault address');
  if (!(await w.vaultExists(server, cfg, addr))) {
    // no vault at the address these words create: maybe its key was changed to these words
    const found = await directoryVault(network, vk.publicKey).catch(() => null);
    if (found) {
      await setVault(network, acct, found);
      return found;
    }
    return addr; // not cached, so the directory is asked again until a vault exists
  }
  await setVault(network, acct, addr);
  return addr;
}

/** A vault the directory lists for this key (checked on chain), restoring an archived entry if the courier can pay. */
async function directoryVault(network: NetworkName, publicKey: Uint8Array): Promise<string | null> {
  const { server, cfg } = await net(network);
  let res = (await w.findVaultsByKey(server, cfg, publicKey)) as { vaults: string[]; restore: unknown };
  if (res.restore) {
    const { courier } = await keysFor(network);
    await w.restoreDirectoryEntry(server, cfg, courier, res.restore);
    res = (await w.findVaultsByKey(server, cfg, publicKey)) as { vaults: string[]; restore: unknown };
  }
  if (!res.vaults.length) return null;
  if (res.vaults.length === 1) return res.vaults[0];
  // several vaults moved to the same words: use the one holding the most XLM
  const xlm = (w.knownAssets(cfg) as { code: string; sac: string }[]).find((a) => a.code === 'XLM')!.sac;
  const held = await Promise.all(res.vaults.map((v) => (w.tokenBalance(server, cfg, xlm, v) as Promise<bigint>).catch(() => 0n)));
  return res.vaults[held.indexOf(held.reduce((m, x) => (x > m ? x : m), 0n))];
}

/** Writes into the history of the account that did it, whichever one is open by now. `also` changes other settings in the same write. */
async function pushHistory(network: NetworkName, accountId: string, item: HistoryItem, also: (now: Meta) => Partial<Meta> = () => ({})) {
  const charged = item.fee === undefined && item.hash ? chargedFee(item.hash) : null;
  const entry = charged === null ? item : { ...item, fee: fmt(charged) };
  await changeMeta((now) => ({ ...accountPatch(now, accountId, (a) => ({ history: { ...a.history, [network]: [entry, ...a.history[network]].slice(0, 200) } })), ...also(now) }));
}

// ---------- transactions on their way ----------
//
// Every transaction of the vault is noted before it leaves, with the last ledger that can take it. So its outcome is
// always found out, even when the browser was closed in the meantime, and nothing is sent twice because the first
// one only looked lost.

/** Thrown before anything is signed: the last transaction is not decided yet. */
class StillOpenError extends Error {}
/** The notes this worker is waiting for itself. */
const waitingFor = new Set<string>();
const withoutNote = (now: Meta, id: string) => ({ sending: (now.sending ?? []).filter((s) => s.id !== id) });
/** After this long an undecided transaction is worth a word on the home screen. */
const SLOW_MS = 15_000;

/** A noted transaction has gone through: writes it down and forgets the note. */
async function arrived(s: Sending, ledger: number) {
  if (s.onward) await saveWaiting(s.network, s.courier, { ...s.onward, after: ledger }); // first of all: the money must never be on the courier without a word
  await pushHistory(s.network, s.accountId, { at: s.at, kind: s.kind, hash: s.hash, summary: s.summary, ok: true }, (now) => ({
    ...withoutNote(now, s.id),
    ...(s.to && !now.sentTo[s.network].includes(s.to) && { sentTo: { ...now.sentTo, [s.network]: [...now.sentTo[s.network], s.to] } }),
  }));
}

/** Finds out what became of the noted transactions of a network, and returns the ones that are still open. One look at a time, so that nothing is written down twice. */
let settling: Promise<unknown> = Promise.resolve();
function settleSending(network: NetworkName): Promise<Sending[]> {
  const look = settling.then(() => lookAtNotes(network));
  settling = look.catch(() => undefined);
  return look;
}
async function lookAtNotes(network: NetworkName): Promise<Sending[]> {
  const notes = ((await getMeta()).sending ?? []).filter((s) => s.network === network);
  if (!notes.length) return [];
  const { server } = await net(network);
  const open: Sending[] = [];
  for (const s of notes) {
    if (waitingFor.has(s.id)) {
      open.push(s);
      continue;
    }
    const said = (await lookUp(server, s).catch(() => null)) as { status: string; result?: { ledger: number } } | null;
    const fee = said?.result ? (feeOf(said.result) as bigint | null) : null;
    if (fee !== null) rememberFee(s.hash, fee);
    // too long ago for the nodes: Horizon knows every transaction
    const status = said?.status !== 'FORGOTTEN' ? said?.status : await wentThrough(network, s.hash).then((yes) => (yes ? 'SUCCESS' : 'NEVER'), () => 'OPEN');
    if (status === 'SUCCESS') await arrived(s, said?.result?.ledger ?? s.last);
    else if (status === 'FAILED' || status === 'NEVER') {
      const warning = status === 'FAILED' ? 'The network ran it, but it failed. Nothing was moved, only the network fee was paid.' : 'The network never took it. Nothing was moved and no fee was paid.';
      await pushHistory(network, s.accountId, { at: s.at, kind: s.kind, hash: status === 'FAILED' ? s.hash : '', summary: `Not done: ${s.summary}`, ok: false, warning }, (now) => withoutNote(now, s.id));
    } else open.push(s);
  }
  return open;
}

/**
 * A website sends what STEQ signed for it, so STEQ is not told when that went through. A node that is a ledger
 * behind would then hand out a sequence number that is used up, and the network would refuse the next transaction.
 * Before that one is made the ledger is asked for the last one: once it is found, older answers no longer count.
 */
const siteTxKey = (network: NetworkName, courier: string) => `siteTx:${network}:${courier}`;
async function lookForSiteTx(network: NetworkName, courier: string) {
  const key = siteTxKey(network, courier);
  const last = (await chrome.storage.session.get(key))[key] as { hash: string; at: number } | undefined;
  if (!last) return;
  const age = Date.now() - last.at;
  const server = (await net(network)).server as { getTransaction: (hash: string) => Promise<{ status: string }> };
  // the site has just sent it, perhaps: a node may need another moment. Perhaps it never will, so this does not wait long
  for (let looks = age < 60_000 ? 3 : 1; looks > 0; looks--) {
    const said = await server.getTransaction(last.hash).catch(() => null);
    if (said && said.status !== 'NOT_FOUND') return chrome.storage.session.remove(key);
    if (looks > 1) await new Promise((r) => setTimeout(r, 700));
  }
  if (age > 300_000) await chrome.storage.session.remove(key); // it has run out
}

/** Nothing new is signed while an earlier transaction of the same courier can still go through. */
async function nothingOpen(network: NetworkName, courier: string) {
  await lookForSiteTx(network, courier);
  const open = (await settleSending(network)).find((s) => s.courier === courier);
  if (open) throw new StillOpenError(`your last transaction (${open.summary}) is still on its way. Wait until the network has decided, about a minute, so that nothing is sent twice`);
}

/** While the key of this account's vault changes, its courier pays for that and nothing else. */
async function noKeyChange(accountId: string) {
  if ((await getMeta()).rotating?.accountId === accountId) throw new StillOpenError('a change of your vault key is on its way. Wait until it is finished, about a minute');
}

type Sent = { hash: string; result: { ledger: number; returnValue?: unknown } };
type Note = Omit<Sending, 'id' | 'hash' | 'last' | 'at'>;
/** Sends one transaction of the vault: notes it, waits for the ledger and writes it into the history. `said` words what really happened. */
async function sendNoted(note: Note, send: (onSend: (sent: { hash: string; last: number }) => Promise<unknown>) => Promise<Sent>, said?: (sent: Sent) => string): Promise<Sent & { summary: string }> {
  await noKeyChange(note.accountId);
  await nothingOpen(note.network, note.courier);
  let noted: Sending | null = null;
  const id = crypto.randomUUID();
  waitingFor.add(id);
  try {
    const sent = await send(({ hash, last }) => {
      const s: Sending = { ...note, id, hash, last, at: Date.now() };
      noted = s;
      return changeMeta((now) => ({ sending: [...withoutNote(now, id).sending, s] }));
    });
    const summary = said?.(sent) ?? note.summary;
    await arrived({ ...noted!, summary }, sent.result.ledger);
    return { ...sent, summary };
  } catch (e) {
    if (noted && !(e instanceof UndecidedError)) await changeMeta((now) => withoutNote(now, id));
    throw e;
  } finally {
    waitingFor.delete(id);
  }
}

// ---------- incoming transfers ----------

interface Incoming {
  hash: string;
  at: number;
  from: string;
  to: string;
  code: string;
  amount: string;
  /** the transaction was sent by this wallet (a swap's output, paid by a pool) */
  own?: boolean;
  /** a token STEQ does not list: its contract and the raw amount (`code` stays empty until its contract has been asked for a name) */
  token?: string;
  units?: string;
}
interface IncomingCache {
  lastLedger: number;
  items: Incoming[];
  /** tokens beyond the listed ones that arrived here, by contract */
  tokens?: Record<string, TokenInfo>;
}
const FIRST_SCAN_LEDGERS = 17_280; // about one day
const MAX_SCAN_LEDGERS = 34_560; // about two days per refresh, to keep public RPCs happy
const KEPT_LEDGERS = 120_000; // public RPCs keep about a week of events

/**
 * Reads events from where the last scan stopped, at most two days at a time. A wallet that was closed for
 * longer catches up with the next refreshes (`upToDate` is false until then); nothing in between is skipped,
 * as far back as the nodes remember.
 */
async function scanFrom<T extends { lastLedger: number }>(server: AnyServer, last: number, read: (range: { startLedger: number; endLedger: number }) => Promise<T>, most = MAX_SCAN_LEDGERS): Promise<{ got: T | null; upToDate: boolean; latest: number }> {
  const latest = Number((await server.getLatestLedger()).sequence);
  const from = Math.max(last ? last + 1 : latest - Math.min(FIRST_SCAN_LEDGERS, most), latest - KEPT_LEDGERS);
  if (from > latest) return { got: null, upToDate: true, latest };
  const range = (startLedger: number) => ({ startLedger, endLedger: Math.min(latest, startLedger + most - 1) });
  let got: T;
  try {
    got = await read(range(from));
  } catch (e) {
    const oldest = /ledger range: (\d+) - /.exec(String(errorText(e)))?.[1];
    if (!oldest) throw e;
    got = await read(range(Number(oldest) + 60)); // no node remembers that far back: start at the oldest ledger they have
  }
  return { got, upToDate: got.lastLedger >= latest, latest };
}

// Oracle prices for the home screen, which refreshes every 20 seconds: read again after a minute
// (Reflector itself updates every five). Swaps never use these; they read the oracles fresh.
const PRICE_TTL_MS = 60_000;
let usdCache: { network: NetworkName; at: number; prices: Record<string, { usd: number; at: number }> } | null = null;
async function oracleUsd(network: NetworkName, server: unknown, cfg: unknown): Promise<Record<string, { usd: number }>> {
  if (usdCache?.network === network && Date.now() - usdCache.at < PRICE_TTL_MS) return { ...usdCache.prices };
  try {
    const prices = (await w.usdPrices(server, cfg, (w.knownAssets(cfg) as { code: string }[]).map((a) => a.code))) as Record<string, { usd: number; at: number }>;
    if (Object.keys(prices).length) usdCache = { network, at: Date.now(), prices };
    return { ...prices };
  } catch {
    return {};
  }
}

// A vault that exists keeps existing, so the home screen asks once per session.
const liveVaults = new Set<string>();
async function vaultLive(network: NetworkName, server: unknown, cfg: unknown, vault: string): Promise<boolean> {
  const key = `${network}:${vault}`;
  if (liveVaults.has(key)) return true;
  const live = Boolean(await w.vaultExists(server, cfg, vault));
  if (live) {
    liveVaults.add(key);
    void chrome.storage.local.set({ [`live:${key}`]: true });
  }
  return live;
}
/** Was this vault seen on the ledger before? Then the full page need not wait for the balances to open a tab. */
async function vaultSeen(network: NetworkName, vault: string | null): Promise<boolean> {
  if (!vault) return false;
  const key = `live:${network}:${vault}`;
  return liveVaults.has(`${network}:${vault}`) || Boolean((await chrome.storage.local.get(key))[key]);
}

// What the marketplace, the launchpad and the DeFi page showed last, so that they open at once and are brought up to
// date behind it. Kept in memory until the wallet is locked or the browser closed, for this network and vault only.
// Nothing is signed from it: every review reads the ledger again.
const seenKey = (page: SeenPage, network: NetworkName, vault: string) => `seen:${page}:${network}:${vault}`;
const SEEN_BYTES = 2_000_000; // the session has room for ten million
async function keepSeen<T>(page: SeenPage, network: NetworkName, vault: string, data: T): Promise<T> {
  if ((await isUnlocked()) && JSON.stringify(data).length <= SEEN_BYTES) await chrome.storage.session.set({ [seenKey(page, network, vault)]: data }).catch(() => undefined);
  return data;
}

// Does the vault still answer to this wallet's words? Its key may have been changed in another browser,
// or by someone who got hold of the words. Read again after ten minutes; no answer counts as yes.
const keyLooks = new Map<string, { at: number; ours: boolean }>();
async function vaultIsOurs(network: NetworkName, server: unknown, cfg: unknown, vault: string): Promise<boolean> {
  const mine = bytesToHex((await keysFor(network)).vk.publicKey);
  const key = `${network}:${vault}:${mine.slice(0, 32)}`;
  const hit = keyLooks.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.ours;
  const onChain = (await w.vaultPublicKey(server, cfg, vault).catch(() => null)) as Uint8Array | null;
  if (!onChain) return true;
  const ours = bytesToHex(onChain) === mine;
  keyLooks.set(key, { at: Date.now(), ours });
  return ours;
}

/** Throws unless the vault exists and answers to this wallet's words: nothing is moved into it otherwise. */
async function vaultReady(network: NetworkName, server: unknown, cfg: unknown, vault: string) {
  if (!(await w.vaultExists(server, cfg, vault))) throw new Error('create your vault first');
  if (!(await vaultIsOurs(network, server, cfg, vault))) throw new Error("this vault's key was changed to other words, so nothing was moved into it");
}

// Soroban-only tokens (no classic issuer, so no Horizon trades): USD from a swap quote of
// 0.001 token into USDC on the wallet's own venues, cached for ten minutes.
const quoteCache = new Map<string, { at: number; usd: number | null }>();
function peekQuoteUsd(code: string): number | null | undefined {
  const hit = quoteCache.get(code);
  return hit && Date.now() - hit.at < 10 * 60_000 ? hit.usd : undefined;
}
async function quoteUsd(server: unknown, cfg: unknown, k: { code: string; decimals: number; sac: string }, usdcSac: string): Promise<number | null> {
  const cached = peekQuoteUsd(k.code);
  if (cached !== undefined) return cached;
  let usd: number | null = null;
  try {
    const units = 10n ** BigInt(Math.max(k.decimals - 3, 0));
    const q = (await w.quoteSwap(server, cfg, { fromSac: k.sac, toSac: usdcSac, units })) as { out: bigint };
    usd = (Number(q.out) / 1e7) * (10 ** k.decimals / Number(units));
  } catch {
    usd = null;
  }
  quoteCache.set(k.code, { at: Date.now(), usd });
  return usd;
}

// v3: every token counts. A v2 cache (the first five listed tokens only) keeps its items, and the last day is read again once.
const incomingKey = (network: NetworkName, vault: string, v = 3) => `incoming${v}:${network}:${vault}`;

async function readIncoming(network: NetworkName, vault: string): Promise<IncomingCache | null> {
  const [key, old] = [incomingKey(network, vault), incomingKey(network, vault, 2)];
  const got = await chrome.storage.local.get([key, old]);
  if (got[key]) return got[key] as IncomingCache;
  return got[old] ? { lastLedger: 0, items: (got[old] as IncomingCache).items } : null;
}

async function writeIncoming(network: NetworkName, vault: string, cache: IncomingCache) {
  await chrome.storage.local.set({ [incomingKey(network, vault)]: cache });
  await chrome.storage.local.remove(incomingKey(network, vault, 2));
}

const newest = (items: Incoming[], n: number) => [...items].sort((a, b) => b.at - a.at).slice(0, n);

/** Codes of the tokens STEQ lists, and the ones the launchpad reserves: a stranger's token must not pass for one. */
function posesAs(code: string, cfg: unknown): string | null {
  const real = [...(w.knownAssets(cfg) as { code: string }[]).map((a) => a.code), ...(w.LAUNCH_RESERVED_SYMBOLS as string[])];
  return real.find((c) => c.toLowerCase() === code.toLowerCase()) ?? null;
}

/** What a token beyond the listed ones is: one from the launchpad, or whatever its contract says. Null when it is not a token. */
async function describeToken(network: NetworkName, server: AnyServer, cfg: unknown, contract: string): Promise<TokenInfo | null> {
  const lp = (w.LAUNCHPAD as Record<string, string | null>)[network];
  const pool = lp ? ((await w.launchpadPool(server, cfg, lp, contract)) as RawPool | null) : null;
  if (pool) return { contract, code: pool.symbol, name: pool.name, decimals: 7, issuer: null, launch: true };
  return (await tokenInfo(server, cfg, contract)) as TokenInfo | null;
}

/** A token STEQ does not list that the user added or that arrived in the vault. */
async function otherToken(meta: Meta, network: NetworkName, vault: string, contract: string): Promise<TokenInfo | null> {
  const added = meta.otherTokens?.[network]?.find((t) => t.contract === contract);
  const seen = (await readIncoming(network, vault))?.tokens?.[contract];
  return added ?? (seen && !seen.launch ? seen : null);
}

const scans = new Map<string, Promise<{ upToDate: boolean }>>();
/** Reads new transfer events since the last scan and caches them per vault. */
async function scanIncoming(network: NetworkName, vault: string, courier: string): Promise<{ upToDate: boolean }> {
  const { server, scanner, cfg } = await net(network);
  type Found = { items: (Incoming & { contract?: string; asset?: string | null })[]; lastLedger: number };
  const { got, upToDate } = await scanFrom<Found>(scanner, (await readIncoming(network, vault))?.lastLedger ?? 0, (range) => w.incomingTransfers(scanner, cfg, [vault, courier], range));
  if (!got) return { upToDate };
  const arrived = got.items.map(({ contract, asset: _asset, ...it }) => (contract ? { ...it, code: '', amount: '', token: contract } : it));
  // the list may have changed while the network was answering: add to what is there now
  const now = (await readIncoming(network, vault)) ?? { lastLedger: 0, items: [] };
  const id = (i: Incoming) => `${i.hash}:${i.token ?? i.code}:${i.units ?? i.amount}:${i.to}`;
  const seen = new Set(now.items.map(id));
  const items = [...arrived.filter((i) => !seen.has(id(i))), ...now.items];
  // name the tokens STEQ does not list: null means it is no token at all, undefined that nobody answered (asked again next time)
  const names: Record<string, TokenInfo | null | undefined> = { ...(now.tokens ?? {}) };
  const strangers = [...new Set(items.flatMap((i) => (i.token && !i.code && !names[i.token] ? [i.token] : [])))].slice(0, 30);
  await Promise.all(strangers.map(async (c) => (names[c] = await describeToken(network, server, cfg, c).catch(() => undefined))));
  const named = items
    .filter((i) => !i.token || i.code || names[i.token] !== null)
    .map((i) => {
      const t = i.token && !i.code ? names[i.token] : null;
      return t ? { ...i, code: t.code, amount: fmt(BigInt(i.units!), t.decimals) } : i;
    });
  await writeIncoming(network, vault, {
    lastLedger: Math.max(got.lastLedger, now.lastLedger),
    // strangers' tokens get their own share of the list, so spam never pushes real deposits out of it
    items: [...newest(named.filter((i) => !i.token), 200), ...newest(named.filter((i) => i.token), 60)].sort((x, y) => y.at - x.at),
    tokens: Object.fromEntries(Object.entries(names).filter((e): e is [string, TokenInfo] => Boolean(e[1])).slice(-200)),
  });
  return { upToDate };
}

/** Same first 4 and last 4 characters, different address: the address-poisoning trick. */
function lookalike(a: string, b: string) {
  return a !== b && a.slice(0, 4) === b.slice(0, 4) && a.slice(-4) === b.slice(-4);
}

/** Addresses this wallet has really dealt with on a network. */
function knownAddresses(meta: Meta, network: NetworkName, cache: IncomingCache | null, own: string[]) {
  const set = new Set<string>([...own, ...meta.sentTo[network], ...meta.contacts.map((c) => c.address)]);
  // a stranger can send any amount of a token of their own, so only listed tokens count
  for (const it of cache?.items ?? []) if (!it.token && Number(it.amount) >= 0.01) set.add(it.from);
  return [...set];
}

function incomingToHistory(items: Incoming[], vault: string, known: string[], cfg: unknown, tokens: Record<string, TokenInfo> = {}): HistoryItem[] {
  return items.map((it) => {
    const twin = known.find((k) => lookalike(k, it.from));
    const stranger = it.token && !tokens[it.token]?.launch ? it.token : null;
    const poses = stranger ? posesAs(it.code, cfg) : null;
    let warning: string | undefined;
    if (it.own) warning = undefined;
    else if (twin) warning = `This sender imitates ${short(twin)} but is a different address. Possible address poisoning: never copy addresses from your history.`;
    else if (poses) warning = `Not the real ${poses}: this token (${short(stranger!)}) only uses its name.`;
    else if (stranger) warning = `STEQ does not list this token (${short(stranger)}). Anyone can make one with any name, so do not trust its name or a link in it.`;
    else if (Number(it.amount) < 0.01 && !known.includes(it.from)) warning = 'Tiny transfer from an unknown address, often spam or address poisoning.';
    return {
      at: it.at,
      kind: 'receive',
      hash: it.hash,
      summary: it.own ? `Received ${it.amount} ${it.code} from ${it.from}, in a transaction of your own` : `Received ${it.amount} ${it.code} from ${it.from}`,
      ok: true,
      to: it.to === vault ? 'vault' : 'courier',
      warning,
    };
  });
}

// ---------- pending sends ----------

interface Pending {
  kind: 'send' | 'swap' | 'nft' | 'market' | 'launch' | 'defi' | 'revoke';
  summary: string;
  needsAck?: boolean;
  ttlMs: number;
  network: NetworkName;
  vault: string;
  to: string;
  code: string;
  amount: string;
  hostFnXdr: string;
  authXdr: string[];
  createdAt: number;
  /** the maximum network fee shown in the preview and approved by the user (stroops) */
  maxFee: bigint;
  /** a send in two steps: the vault pays the courier, and the courier pays this on with a memo (core/exchange.mjs) */
  onward?: Onward;
  /** an Aquarius deposit, withdrawal or claim */
  defi?: DefiPlan;
}
interface Memo {
  type: 'text' | 'id';
  value: string;
}
interface Onward {
  to: string;
  memo: Memo | null;
  code: string;
  amount: string;
}
const pending = new Map<string, Pending>();
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const SEND_TTL_MS = 120_000;
const SWAP_TTL_MS = 30_000;
const MAX_SLIPPAGE_BPS = 500;
/** A slippage limit from the page, checked. */
function slippage(bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 1 || bps > MAX_SLIPPAGE_BPS) throw new Error(`slippage must be between 0.01% and ${MAX_SLIPPAGE_BPS / 100}%`);
  return BigInt(bps);
}

const MARKETS = new Set(Object.values(w.MARKETPLACE as Record<string, string | null>).filter(Boolean) as string[]);
const LAUNCHPADS = new Set(Object.values(w.LAUNCHPAD as Record<string, string | null>).filter(Boolean) as string[]);
/** Symbols of launch tokens the wallet has read, so their transfers read as "123 QCAT". */
const launchSymbols = new Map<string, string>();
/** The quote asset code of each launch token's pool (XLM, USDC, ...). */
const launchQuoteCodes = new Map<string, string>();
/** The code of a launchpad quote asset contract, on any network. */
function quoteCode(sac: string): string {
  for (const list of Object.values(w.LAUNCH_QUOTES as Record<string, { code: string; sac: string }[]>)) {
    const q = list.find((x) => x.sac === sac);
    if (q) return q.code;
  }
  return short(sac);
}
const SUSHI_ROUTERS = new Set(Object.values(w.SUSHI_V3 as Record<string, { router: string }>).map((s) => s.router));

// ---------- payments with a memo (core/exchange.mjs) ----------

/** The second step of a send with a memo, while it has not gone through: the money is on the courier. */
interface Waiting extends Onward {
  units: string;
  at: number;
  /** the ledger in which the vault paid the courier */
  after: number;
  /** the last payment that was tried, which may still go through until its last ledger */
  sent?: { hash: string; last: number };
}
const waitingKey = (network: NetworkName, courier: string) => `waiting:${network}:${courier}`;
async function readWaiting(network: NetworkName, courier: string): Promise<Waiting | null> {
  const key = waitingKey(network, courier);
  return ((await chrome.storage.local.get(key))[key] as Waiting | undefined) ?? null;
}
const saveWaiting = (network: NetworkName, courier: string, w: Waiting) => chrome.storage.local.set({ [waitingKey(network, courier)]: w });
const clearWaiting = (network: NetworkName, courier: string) => chrome.storage.local.remove(waitingKey(network, courier));

/** Emptying or changing the courier would take the money of a payment that is waiting there, so that one comes first. */
async function nothingWaiting(network: NetworkName, courier: string) {
  await noKeyChange((await getMeta()).activeAccount);
  await nothingOpen(network, courier);
  if (await readWaiting(network, courier)) throw new Error('a payment is waiting on your courier: finish it or take it back on the home screen first');
}

async function rememberRecipient(network: NetworkName, to: string) {
  await changeMeta((now) => (now.sentTo[network].includes(to) ? null : { sentTo: { ...now.sentTo, [network]: [...now.sentTo[network], to] } }));
}

/** The payment went through: forget that it was waiting and write it down. */
async function paidOn(network: NetworkName, me: string, courier: string, w: Waiting, hash: string) {
  await clearWaiting(network, courier);
  await rememberRecipient(network, w.to);
  await pushHistory(network, me, { at: Date.now(), kind: 'send', hash, summary: `Sent ${w.amount} ${w.code} to ${w.to}${w.memo ? `, memo ${w.memo.value}` : ''}`, ok: true });
}

/** What became of the last try: its hash if it went through after all, null if it never will. */
async function lastTry(network: NetworkName, server: unknown, { sent }: Waiting): Promise<string | null> {
  if (!sent) return null;
  try {
    return (await settled(server, sent)) as string | null;
  } catch (e) {
    if (e instanceof RefusedError) return null;
    if (e instanceof ForgottenError) return (await wentThrough(network, sent.hash)) ? sent.hash : null;
    throw e;
  }
}

/** The second step: the courier pays the money on, as an ordinary payment with the memo. */
async function payOn(network: NetworkName, me: string, server: unknown, cfg: unknown, courier: { publicKey(): string }, waiting: Waiting): Promise<string> {
  const from = courier.publicKey();
  const { asset } = (w.knownAssets(cfg) as { code: string; asset?: unknown }[]).find((a) => a.code === waiting.code)!;
  let hash: string;
  try {
    hash =
      (await lastTry(network, server, waiting)) ??
      ((await payWithMemo(server, cfg, courier, {
        to: waiting.to,
        asset,
        amount: waiting.amount,
        memo: waiting.memo,
        after: waiting.after,
        onSend: (sent: { hash: string; last: number }) => saveWaiting(network, from, { ...waiting, sent }),
      })) as string);
  } catch (e) {
    throw new HintError(`${waiting.amount} ${waiting.code} left your vault but did not reach the address: ${errorText(e)}. It is on your courier: finish the payment or take it back on the home screen.`, { waiting: true });
  }
  await paidOn(network, me, from, waiting, hash);
  return hash;
}

/** An error the page can help with: a missing memo, a missing trustline, or a payment that stopped halfway. */
class HintError extends Error {
  constructor(
    message: string,
    public detail: ErrorDetail,
  ) {
    super(message);
  }
}

/**
 * A payment without a memo to an address that wants one is lost to the sender. Two ways to know: the
 * account asks for it on the ledger (SEP-29), or its latest payments show it is an exchange or a service.
 * Returns a warning when that could not be looked up.
 */
async function askForMemo(network: NetworkName, server: unknown, cfg: unknown, account: string, sure: boolean): Promise<string | null> {
  const [required, payments] = await Promise.all([memoRequired(server, account) as Promise<boolean>, sure ? [] : recentPayments(network, account).catch(() => null)]);
  if (required) throw new HintError('this address only takes payments with a memo. Add the memo you were given for it.', { memo: 'required' });
  if (!payments) return 'STEQ could not check whether this address expects a memo. If it belongs to an exchange, go back and add the memo it gave you.';
  const listed = new Set((w.knownAssets(cfg) as { code: string; asset?: { issuer?: string } }[]).filter((a) => a.asset?.issuer).map((a) => `${a.code}:${a.asset!.issuer}`));
  if (looksLikeService(payments, account, listed)) {
    throw new HintError('this looks like the address of an exchange or a service: almost every payment to it carries a memo. Without yours, it cannot tell that the money is from you.', { memo: 'likely' });
  }
  return null;
}

/** Exchanges only credit the assets they trade: anything else sent to one is as good as gone. */
async function notToAnExchange(network: NetworkName, server: unknown, cfg: unknown, to: string, what: string) {
  try {
    await askForMemo(network, server, cfg, to, false);
  } catch (e) {
    if (e instanceof HintError) throw new Error(`this looks like the address of an exchange or a service, and those do not take ${what}`);
    throw e;
  }
}

/** The contracts STEQ knows by name: none of them is a wallet, so nothing is ever sent to one by hand. */
function knownContracts(network: NetworkName, cfg: unknown): Map<string, string> {
  const at = (m: unknown) => (m as Record<string, string | null | undefined>)[network];
  const names: [string | null | undefined, string][] = [
    ...(w.knownAssets(cfg) as { code: string; sac: string }[]).map((a): [string, string] => [a.sac, `the ${a.code} token contract`]),
    [FACTORY[network], 'the STEQ vault factory'],
    [at(w.LAUNCHPAD), 'the STEQ launchpad'],
    [at(w.MARKETPLACE), 'the STEQ NFT marketplace'],
    [at(w.DIRECTORY), 'the STEQ vault directory'],
    ...[...knownCollections(network)].map((c): [string, string] => [c, 'an NFT collection contract']),
    [at(w.SOROSWAP_ROUTER), 'the Soroswap router'],
    [at(w.AQUARIUS_ROUTER), 'the Aquarius router'],
    [(w.SUSHI_V3 as Record<string, { router: string } | undefined>)[network]?.router, 'the SushiSwap router'],
  ];
  return new Map(names.filter((n): n is [string, string] => Boolean(n[0])));
}

/**
 * Human-readable lines for what the vault signs, decoded from the simulated invocation tree. `aquaPool`: a contract
 * known to be an Aquarius pool, and words for the calls it takes itself.
 */
/** Token calls that take an amount, besides transfer and approve, with their number of arguments. */
const TAKES: Record<string, number> = { burn: 2, burn_from: 3, transfer_from: 4 };
function prettyCalls(decoded: Decoded[], assets: { code: string; sac: string; decimals: number }[], vault: string, router: string | null, courier?: string, aquaRouter?: string, aquaPool?: { pool: string; line?: (call: Decoded) => string | null }): string[] {
  /** the pool a swap or a deposit goes to: what its own calls pay is paid there */
  let poolLabel: string | null = null;
  const name = (addr: string) => {
    if (addr === vault) return 'your vault';
    if (addr === courier) return `your courier ${addr}`;
    if (AQUARIUS_ROUTERS.has(addr)) return `the Aquarius router ${addr}`; // a swap there goes through the router itself
    return poolLabel ? `${poolLabel} ${addr}` : addr;
  };
  const tok = (sac: string) => assets.find((a) => a.sac === sac);
  const walk = (c: Decoded, depth: number): string[] => {
    const outer = poolLabel;
    const lines = describe(c, depth);
    poolLabel = outer; // the name holds only under that one call: another address next to it is not the pool
    return lines;
  };
  const describe = (c: Decoded, depth: number): string[] => {
    const pad = '  '.repeat(depth);
    let line: string;
    const token = c.contract ? tok(c.contract) : undefined;
    const pool = aquariusLine(c, tok, name);
    if (pool) {
      poolLabel = pool.pool;
      line = pad + pool.line;
      // the router passes the same call on to the pool, and a withdrawal gives back exactly the shares it names
      const same = (s: Decoded) => s.fn === c.fn && String(s.args) === String([c.args[0], ...c.args.slice(3)]);
      const shares = (s: Decoded) => c.fn === 'withdraw' && s.fn === 'burn' && !s.subs.length && String(s.args) === String([c.args[0], c.args[3]]);
      const under = (s: Decoded) => (shares(s) ? [`${pad}    Pool shares: give back ${String(c.args[3])} from ${name(String(c.args[0]))}`] : walk(s, depth + 2));
      return [line, ...c.subs.flatMap((s) => (same(s) ? [`${pad}  ${pool.pool} ${s.contract}: the same, passed on to it`, ...s.subs.flatMap(under)] : walk(s, depth + 1)))];
    } else if (aquaPool && c.contract === aquaPool.pool && c.fn === 'gauges_claim' && c.args.length === 1) {
      line = `${pad}Aquarius pool ${c.contract}: pay the extra rewards earned there to ${name(String(c.args[0]))}`;
    } else if (depth === 0 && aquaPool && c.contract === aquaPool.pool && aquaPool.line?.(c)) {
      poolLabel = 'the pool';
      line = aquaPool.line(c)!;
    } else if (token && c.fn === 'transfer' && c.args.length === 3) {
      line = `${pad}${token.code} token: transfer ${fmt(BigInt(c.args[2] as bigint), token.decimals)} ${token.code} from ${name(String(c.args[0]))} to ${name(String(c.args[1]))}`;
    } else if ((token || launchSymbols.has(String(c.contract))) && c.fn === 'approve' && c.args.length === 4 && typeof c.args[2] === 'bigint') {
      const amount = c.args[2] as bigint;
      const code = token?.code ?? launchSymbols.get(String(c.contract))!;
      const most = (findApprovals([c]) as Permission[])[0].unlimited ? `any amount of ${code}` : `up to ${fmt(amount, token?.decimals ?? 7)} ${code}`;
      line =
        amount <= 0n
          ? `${pad}${code} token: ${name(String(c.args[1]))} may no longer spend ${code} from ${name(String(c.args[0]))}`
          : `${pad}${code} token: allow ${name(String(c.args[1]))} to spend ${most} from ${name(String(c.args[0]))} until ledger ${String(c.args[3])}`;
    } else if ((token || launchSymbols.has(String(c.contract))) && TAKES[c.fn] === c.args.length && typeof c.args[c.args.length - 1] === 'bigint') {
      const code = token?.code ?? launchSymbols.get(String(c.contract))!;
      const much = `${fmt(c.args[c.args.length - 1] as bigint, token?.decimals ?? 7)} ${code}`;
      const [who, owner, to] = c.args.map((x) => name(String(x)));
      const how = 'with a permission it was given earlier';
      line =
        c.fn === 'burn'
          ? `${pad}${code} token: destroy ${much} from ${who}, for good`
          : c.fn === 'burn_from'
            ? `${pad}${code} token: ${who} destroys ${much} from ${owner}, for good, ${how}`
            : `${pad}${code} token: ${who} moves ${much} from ${owner} to ${to}, ${how}`;
    } else if (router && c.contract === router && c.fn === 'swap_exact_tokens_for_tokens' && c.args.length === 5) {
      const path = c.args[2] as string[];
      const a = tok(path[0]);
      const b = tok(path[path.length - 1]);
      const hop = tok(path[1]);
      poolLabel = `the Soroswap ${a?.code ?? '?'}/${hop?.code ?? '?'} pool`;
      line = `${pad}Soroswap router: swap ${a ? fmt(BigInt(c.args[0] as bigint), a.decimals) : String(c.args[0])} ${a?.code ?? path[0]} for at least ${b ? fmt(BigInt(c.args[1] as bigint), b.decimals) : String(c.args[1])} ${b?.code ?? path[path.length - 1]}, paid to ${name(String(c.args[3]))}`;
    } else if (aquaRouter && c.contract === aquaRouter && c.fn === 'swap_chained' && c.args.length === 5) {
      // swap_chained(user, [(pair tokens, pool id, token out)...], token in, amount in, min out)
      const hops = c.args[1] as unknown[][];
      const a = tok(String(c.args[2]));
      const lastOut = hops.length ? String(hops[hops.length - 1][2]) : '';
      const b = tok(lastOut);
      const firstPair = hops.length ? (hops[0][0] as string[]).map((s) => tok(String(s))?.code ?? short(String(s))) : [];
      poolLabel = `the Aquarius ${firstPair.join('/')} pool`;
      const via = hops.slice(0, -1).map((h) => tok(String(h[2]))?.code ?? short(String(h[2])));
      line = `${pad}Aquarius router: swap ${a ? fmt(BigInt(c.args[3] as bigint), a.decimals) : String(c.args[3])} ${a?.code ?? String(c.args[2])}${via.length ? ` via ${via.join(', ')}` : ''} for at least ${b ? fmt(BigInt(c.args[4] as bigint), b.decimals) : String(c.args[4])} ${b?.code ?? lastOut}, for ${name(String(c.args[0]))}`;
    } else if (SUSHI_ROUTERS.has(String(c.contract)) && c.fn === 'swap_exact_input' && c.args.length === 1) {
      // SushiSwap v3 swap_exact_input({ amount_in, amount_out_minimum, fees, path, recipient, sender, deadline })
      const p = c.args[0] as { amount_in: bigint; amount_out_minimum: bigint; fees: number[]; path: string[]; recipient: string };
      const path = (p.path ?? []).map(String);
      const a = tok(path[0]);
      const b = tok(path[path.length - 1]);
      const via = path.slice(1, -1).map((s) => tok(s)?.code ?? short(s));
      poolLabel = `the SushiSwap v3 ${a?.code ?? '?'}/${tok(path[1])?.code ?? '?'} pool (fee ${((p.fees?.[0] ?? 0) / 10000).toFixed(2)}%)`;
      line = `${pad}SushiSwap v3 router: swap ${a ? fmt(BigInt(p.amount_in), a.decimals) : String(p.amount_in)} ${a?.code ?? '?'}${via.length ? ` via ${via.join(', ')}` : ''} for at least ${b ? fmt(BigInt(p.amount_out_minimum), b.decimals) : String(p.amount_out_minimum)} ${b?.code ?? '?'}, paid to ${name(String(p.recipient))}`;
    } else if (c.fn === 'exchange' && c.args.length === 6 && String(c.args[0]) === vault && w.curvePoolCoins(String(c.contract))) {
      // Curve StableSwap pool exchange(caller, i, j, dx, min_dy, receiver)
      const coins = w.curvePoolCoins(String(c.contract)) as string[];
      const a = tok(coins[Number(c.args[1])]);
      const b = tok(coins[Number(c.args[2])]);
      poolLabel = `the Curve ${coins.map((x) => tok(x)?.code ?? short(x)).join('/')} pool`;
      line = `${pad}Curve pool ${c.contract}: swap ${a ? fmt(BigInt(c.args[3] as bigint), a.decimals) : String(c.args[3])} ${a?.code ?? '?'} for at least ${b ? fmt(BigInt(c.args[4] as bigint), b.decimals) : String(c.args[4])} ${b?.code ?? '?'}, paid to ${name(String(c.args[5]))}`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'launch' && c.args.length === 10) {
      const firstBuy = BigInt(c.args[8] as bigint);
      const logo = c.args[5] as Uint8Array | undefined;
      const q = quoteCode(String(c.args[3]));
      line = `${pad}STEQ launchpad: launch ${String(c.args[2])} ("${String(c.args[1])}"), 1,000,000,000 tokens into a locked ${q} pool starting at $3,200, dev fee (fixed forever) ${(Number(c.args[4]) / 100).toFixed(2)}% to ${name(String(c.args[0]))}${logo && logo.length ? `, with a ${(logo.length / 1024).toFixed(1)} KB logo stored on chain` : ''}${firstBuy > 0n ? `, then buy with ${fmt(firstBuy)} ${q} for at least ${fmt(BigInt(c.args[9] as bigint))} ${String(c.args[2])}` : ''}${(() => {
        const i = c.args[6] as Record<string, unknown> | undefined;
        const n = i ? Object.values(i).filter((v) => String(v ?? '')).length : 0;
        return n ? `, with a description/links stored on chain (${n} field${n === 1 ? '' : 's'})` : '';
      })()}`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'claim' && c.args.length === 1) {
      line = `${pad}STEQ launchpad: pay the ${launchSymbols.get(String(c.args[0])) ?? short(String(c.args[0]))} dev fees earned so far (in ${launchQuoteCodes.get(String(c.args[0])) ?? 'the pool asset'}) to the dev, or to the wallet the dev redirected them to`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'redirect_fees' && c.args.length === 2) {
      line = `${pad}STEQ launchpad: send all ${launchSymbols.get(String(c.args[0])) ?? short(String(c.args[0]))} dev fees (in ${launchQuoteCodes.get(String(c.args[0])) ?? 'the pool asset'}) to ${name(String(c.args[1]))} from now on, for good (once only, never changed back)`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'set_logo' && c.args.length === 2) {
      const logo = c.args[1] as Uint8Array | undefined;
      line = `${pad}STEQ launchpad: store a ${((logo?.length ?? 0) / 1024).toFixed(1)} KB image as the logo of ${launchSymbols.get(String(c.args[0])) ?? short(String(c.args[0]))} (once; it can never be replaced)`;
    } else if (LAUNCHPADS.has(String(c.contract)) && (c.fn === 'buy' || c.fn === 'sell') && c.args.length === 4) {
      const sym = launchSymbols.get(String(c.args[1])) ?? short(String(c.args[1]));
      const q = launchQuoteCodes.get(String(c.args[1])) ?? 'quote';
      line =
        c.fn === 'buy'
          ? `${pad}STEQ launchpad: buy ${sym} with ${fmt(BigInt(c.args[2] as bigint))} ${q} for at least ${fmt(BigInt(c.args[3] as bigint))} ${sym}, for ${name(String(c.args[0]))}`
          : `${pad}STEQ launchpad: sell ${fmt(BigInt(c.args[2] as bigint))} ${sym} for at least ${fmt(BigInt(c.args[3] as bigint))} ${q}, paid to ${name(String(c.args[0]))}`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'swap' && c.args.length === 6) {
      const sym = launchSymbols.get(String(c.args[1])) ?? short(String(c.args[1]));
      const q = quoteCode(String(c.args[2]));
      line = c.args[3]
        ? `${pad}STEQ DEX: buy ${sym} on the ${sym}/${q} pair with ${fmt(BigInt(c.args[4] as bigint))} ${q} for at least ${fmt(BigInt(c.args[5] as bigint))} ${sym}, for ${name(String(c.args[0]))}`
        : `${pad}STEQ DEX: sell ${fmt(BigInt(c.args[4] as bigint))} ${sym} on the ${sym}/${q} pair for at least ${fmt(BigInt(c.args[5] as bigint))} ${q}, paid to ${name(String(c.args[0]))}`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'add_liquidity' && c.args.length === 6) {
      const sym = launchSymbols.get(String(c.args[1])) ?? short(String(c.args[1]));
      const q = quoteCode(String(c.args[2]));
      line = `${pad}STEQ DEX: add liquidity to the ${sym}/${q} pair from ${name(String(c.args[0]))}, using at most ${fmt(BigInt(c.args[3] as bigint))} ${sym} and ${fmt(BigInt(c.args[4] as bigint))} ${q} at the pair's ratio, for at least ${String(c.args[5])} shares that only you can take out`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'remove_liquidity' && c.args.length === 6) {
      const sym = launchSymbols.get(String(c.args[1])) ?? short(String(c.args[1]));
      const q = quoteCode(String(c.args[2]));
      line = `${pad}STEQ DEX: take ${String(c.args[3])} of your liquidity shares out of the ${sym}/${q} pair, for at least ${fmt(BigInt(c.args[4] as bigint))} ${sym} and ${fmt(BigInt(c.args[5] as bigint))} ${q}, paid to ${name(String(c.args[0]))}`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'create_pair' && c.args.length === 5) {
      const sym = launchSymbols.get(String(c.args[1])) ?? short(String(c.args[1]));
      const q = quoteCode(String(c.args[2]));
      line = `${pad}STEQ DEX: open a new ${sym}/${q} pair with ${fmt(BigInt(c.args[3] as bigint))} ${sym} and ${fmt(BigInt(c.args[4] as bigint))} ${q} from ${name(String(c.args[0]))} (a small part of the shares stays locked forever)`;
    } else if (LAUNCHPADS.has(String(c.contract)) && c.fn === 'claim_pair' && c.args.length === 2) {
      line = `${pad}STEQ DEX: pay the ${launchSymbols.get(String(c.args[0])) ?? short(String(c.args[0]))} dev fees of the ${quoteCode(String(c.args[1]))} pair to the dev`;
    } else if (c.fn === 'transfer' && c.args.length === 3 && typeof c.args[2] === 'bigint' && launchSymbols.has(String(c.contract))) {
      const sym = launchSymbols.get(String(c.contract))!;
      line = `${pad}${sym} token: transfer ${fmt(BigInt(c.args[2] as bigint))} ${sym} from ${name(String(c.args[0]))} to ${name(String(c.args[1]))}`;
    } else if (MARKETS.has(String(c.contract)) && c.fn === 'list' && c.args.length === 5) {
      const t = tok(String(c.args[3]));
      line = `${pad}STEQ marketplace: list NFT ${c.args[1]} token #${c.args[2]} for ${t ? fmt(BigInt(c.args[4] as bigint), t.decimals) : String(c.args[4])} ${t?.code ?? String(c.args[3])}, sold by ${name(String(c.args[0]))} (the NFT is held by the marketplace until it sells or you cancel)`;
    } else if (MARKETS.has(String(c.contract)) && c.fn === 'buy' && c.args.length === 4) {
      const t = tok(String(c.args[2]));
      line = `${pad}STEQ marketplace: buy listing #${c.args[1]} for exactly ${t ? fmt(BigInt(c.args[3] as bigint), t.decimals) : String(c.args[3])} ${t?.code ?? String(c.args[2])}; the NFT goes to ${name(String(c.args[0]))}`;
    } else if (MARKETS.has(String(c.contract)) && c.fn === 'cancel' && c.args.length === 1) {
      line = `${pad}STEQ marketplace: cancel listing #${c.args[0]}; the NFT goes back to the seller`;
    } else if (MARKETS.has(String(c.contract)) && c.fn === 'set_price' && c.args.length === 2) {
      line = `${pad}STEQ marketplace: change the price of listing #${c.args[0]} to ${fmt(BigInt(c.args[1] as bigint), 7)} (in the listing's payment token)`;
    } else if (c.contract === vault && c.fn === 'rotate_key' && c.args.length === 1) {
      const k = c.args[0] as Uint8Array;
      line = `${pad}Your vault: replace the ML-DSA-87 key that controls it with a new key (starts ${k && k.length ? bytesToHex(Uint8Array.from(k).slice(0, 8)) : '?'}…, ${k?.length ?? 0} bytes). After this only the new key can move anything.`;
    } else if (c.fn === 'transfer' && c.args.length === 3 && typeof c.args[2] === 'number') {
      // SEP-50 NFT transfer(from, to, token_id)
      line = `${pad}NFT ${c.contract}: transfer token #${c.args[2]} from ${name(String(c.args[0]))} to ${name(String(c.args[1]))}`;
    } else if ((c.fn === 'approve' && c.args.length === 4) || (c.fn === 'approve_for_all' && c.args.length === 3)) {
      // spending permissions of tokens STEQ does not know, and of NFTs
      const [p] = findApprovals([{ ...c, subs: [] }]) as Permission[];
      const what = p.kind === 'nftAll' ? 'every token' : p.kind === 'nft' ? `token #${p.tokenId}` : p.unlimited ? 'any amount' : `up to ${p.amount} units`;
      const who = `${pad}${p.kind === 'token' ? 'Token' : 'NFT'} ${c.contract}: `;
      line = p.revoke
        ? `${who}${name(p.spender)} may no longer take ${p.kind === 'nft' ? what : 'any'} from ${name(String(c.args[0]))}`
        : `${who}allow ${name(p.spender)} to take ${what} from ${name(String(c.args[0]))} until ledger ${p.until}`;
    } else if (c.fn === 'mint' && c.args.length === 1 && String(c.args[0]) === vault) {
      line = `${pad}NFT ${c.contract}: mint the next token to your vault`;
    } else {
      line = `${pad}${c.contract ?? ''} ${c.fn}(${c.args.map((x) => showArg(x)).join(', ')})`;
    }
    return [oneLine(line), ...c.subs.flatMap((s) => walk(s, depth + 1))];
  };
  return decoded.flatMap((c) => walk(c, 0));
}


// ---------- DeFi (defi.ts) ----------

/** The ledger of this wallet's last deposit, withdrawal or claim: the next one must not be simulated in that same ledger. */
const defiLedger: Record<NetworkName, number> = { mainnet: 0, testnet: 0 };
/** `forPage`: only to be shown. What the vault signs is planned through the wallet's own line to the network. */
async function defiContext(forPage = false): Promise<DefiContext> {
  const { network } = await getMeta();
  const [vault, { server: own, reader, scanner, cfg }] = [await vaultAddress(network), await net(network)];
  const server = forPage ? reader : (own as AnyServer);
  return { network, server, scanner, cfg, vault, oracle: await oracleUsd(network, server, cfg) };
}

// ---------- launchpad helpers ----------

interface RawPool {
  token: string;
  creator: string;
  name: string;
  symbol: string;
  image: string;
  createdAt: number;
  index: number;
  quote: string;
  virtualReserve: bigint;
  quoteReserve: bigint;
  tokenReserve: bigint;
  creatorFeeBps: number;
  devFees: bigint;
  devFeesClaimed: bigint;
  volume: bigint;
  trades: number;
  graduated: boolean;
  /** where the dev fees go if redirected (for good), else null */
  feeTo: string | null;
  /** the STEQ DEX graduation pair, once graduated */
  pair: RawPair | null;
  /** supply left after the graduation burn */
  supply: bigint;
}

interface RawPair {
  token: string;
  quote: string;
  dev: string;
  devFeeBps: number;
  quoteReserve: bigint;
  tokenReserve: bigint;
  shares: bigint;
  locked: bigint;
  devFees: bigint;
  devFeesClaimed: bigint;
  volume: bigint;
  trades: number;
}

/** Dev fees not claimed yet: the curve's plus, once graduated, the graduation pair's (same asset, one claim). */
const unclaimedOf = (p: RawPool) => p.devFees + (p.pair?.devFees ?? 0n);

/**
 * USD prices of the launchpad's quote assets, from the launchpad's own oracle
 * (the prices a launch uses). Testnet test assets have no real value, but their
 * stand-in oracle mirrors mainnet prices so the testnet launchpad reads the same.
 */
async function quoteUsdPrices(network: NetworkName, server: unknown, cfg: unknown): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  await Promise.all(
    (w.LAUNCH_QUOTES[network] as { code: string }[]).map(async (q) => {
      const p = (await w.launchOraclePrice(server, cfg, network, q.code).catch(() => null)) as { usd: number } | null;
      if (p && p.usd > 0) out[q.code] = p.usd;
    }),
  );
  return out;
}

/** About the most `quote` a dev's first buy can spend and stay within 5% of the supply. */
function maxFirstBuy(quoteUsd: number | undefined, feeBps: number): number | null {
  if (!quoteUsd) return null;
  const v = Number(w.LAUNCH_START_USD) / quoteUsd;
  const share = Number(w.LAUNCH_MAX_FIRST_BUY_BPS) / 10_000;
  const net = (v * share) / (1 - share);
  return (net / (1 - feeBps / 10_000 - Number(w.LAUNCH_POOL_FEE_BPS) / 10_000)) * 0.995;
}

/** Most US dollars one launchpad buy may spend from the app while the launchpad is new (null: no limit). */
const MAX_LAUNCH_BUY_USD: Record<NetworkName, number | null> = { mainnet: 150, testnet: null };

/** Why a launch token looks like it pretends to be something else, or null. */
function launchSpam(symbol: string, name: string, network: NetworkName): string | null {
  const s = symbol.toUpperCase();
  void network;
  const known = new Set(['XLM', 'USDC', 'EURC', 'BTC', 'ETH', 'USDT', 'USDT0', 'AQUA', 'YXLM', 'PYUSD', 'SOL', 'USD', 'EUR']);
  if (known.has(s)) return `This token uses the ticker ${s}, but it is not ${s}: it is a launchpad token anyone could create.`;
  if (/\bsteq\b/i.test(name) || /^STEQ/.test(s)) return 'STEQ does not launch tokens of its own: this is not an official STEQ token.';
  return null;
}

function toLaunchPool(p: RawPool, vault: string, usd: Record<string, number>, held: bigint, network: NetworkName, myShares = 0n): LaunchPool {
  launchSymbols.set(p.token, p.symbol);
  const code = quoteCode(p.quote);
  launchQuoteCodes.set(p.token, code);
  const mcapQuote = w.launchMcap(p) as number;
  const quoteUsd = usd[code] ?? null;
  return {
    token: p.token,
    creator: p.creator,
    name: p.name,
    symbol: p.symbol,
    image: p.image,
    createdAt: p.createdAt,
    index: p.index,
    quote: p.quote,
    quoteCode: code,
    quoteUsd,
    priceQuote: w.launchPrice(p) as number,
    mcapQuote,
    mcapUsd: quoteUsd === null ? null : mcapQuote * quoteUsd,
    volumeQuote: fmt(p.volume + (p.pair?.volume ?? 0n)),
    trades: p.trades + (p.pair?.trades ?? 0),
    creatorFeeBps: p.creatorFeeBps,
    devFeesQuote: fmt(unclaimedOf(p)),
    devFeesClaimedQuote: fmt(p.devFeesClaimed + (p.pair?.devFeesClaimed ?? 0n)),
    liquidityQuote: fmt(w.launchLiquidity(p) as bigint),
    graduated: p.graduated,
    feeTo: p.feeTo,
    feesToMe: p.feeTo === vault,
    bonded: w.launchBonded(p) as number,
    lineQuote: fmt(p.virtualReserve * (w.LAUNCH_GRAD_MULT as bigint)),
    pair: p.pair
      ? {
          quoteReserve: fmt(p.pair.quoteReserve),
          tokenReserve: fmt(p.pair.tokenReserve),
          shares: p.pair.shares.toString(),
          locked: p.pair.locked.toString(),
          lockedPct: Number((p.pair.locked * 10_000n) / p.pair.shares) / 100,
          myShares: myShares.toString(),
          myPct: Number((myShares * 1_000_000n) / p.pair.shares) / 10_000,
          myToken: fmt((myShares * p.pair.tokenReserve) / p.pair.shares),
          myQuote: fmt((myShares * p.pair.quoteReserve) / p.pair.shares),
        }
      : null,
    mine: p.creator === vault,
    holding: fmt(held),
    holdingUnits: held.toString(),
    spam: launchSpam(p.symbol, p.name, network),
    logo: null,
  };
}

/** Addresses that ever held a launch token, from its events, kept per token and read on like the trades. */
const launchHolderCache = new Map<string, { addrs: Set<string>; last: number; partial: boolean }>();
async function launchHolderAddresses(network: NetworkName, server: unknown, p: RawPool) {
  const key = `${network}:${p.token}`;
  const latest = (await (server as { getLatestLedger: () => Promise<{ sequence: number }> }).getLatestLedger()).sequence;
  let entry = launchHolderCache.get(key);
  if (!entry) {
    const age = Math.max(0, Math.floor(Date.now() / 1000) - p.createdAt);
    const start = latest - Math.ceil(age / LEDGER_SECONDS) - 60;
    entry = { addrs: new Set(), last: Math.max(start, latest - EVENT_WINDOW) - 1, partial: start < latest - EVENT_WINDOW };
  }
  if (latest > entry.last) {
    let from = entry.last + 1;
    let fresh: string[];
    try {
      fresh = await w.launchTokenAddresses(server, p.token, { startLedger: from, endLedger: latest });
    } catch (e) {
      // the RPC keeps fewer ledgers than asked for: start at its oldest one
      const m = /(\d{5,})\D+(\d{5,})/.exec(String((e as Error).message ?? e));
      if (!m) throw e;
      from = Number(m[1]) + 1;
      entry.partial = true;
      fresh = await w.launchTokenAddresses(server, p.token, { startLedger: from, endLedger: latest });
    }
    for (const a of fresh) entry.addrs.add(a);
    entry.last = latest;
    launchHolderCache.set(key, entry);
  }
  return entry;
}

/**
 * Trades of a launch token from the launchpad's events, kept per token and read
 * on from where the last read stopped. Public RPCs keep about a week of events:
 * older trades are not shown (`partial`).
 */
const launchTradeCache = new Map<string, { trades: LaunchTrade[]; last: number; partial: boolean }>();
const LEDGER_SECONDS = 5;
const EVENT_WINDOW = 120_000;
async function launchTradesOf(network: NetworkName, server: unknown, cfg: unknown, lp: string, p: RawPool) {
  const key = `${network}:${p.token}`;
  const latest = (await (server as { getLatestLedger: () => Promise<{ sequence: number }> }).getLatestLedger()).sequence;
  let entry = launchTradeCache.get(key);
  if (!entry) {
    const age = Math.max(0, Math.floor(Date.now() / 1000) - p.createdAt);
    const start = latest - Math.ceil(age / LEDGER_SECONDS) - 60;
    entry = { trades: [], last: Math.max(start, latest - EVENT_WINDOW) - 1, partial: start < latest - EVENT_WINDOW };
  }
  if (latest > entry.last) {
    let from = entry.last + 1;
    let fresh: { at: number; hash: string; trader: string; buy: boolean; amount: bigint; tokens: bigint; quoteReserve: bigint; tokenReserve: bigint }[] = [];
    try {
      fresh = await w.launchpadTrades(server, cfg, lp, p.token, { startLedger: from, endLedger: latest });
    } catch (e) {
      // the RPC keeps fewer ledgers than asked for: start at its oldest one
      const m = /(\d{5,})\D+(\d{5,})/.exec(String((e as Error).message ?? e));
      if (!m) throw e;
      from = Number(m[1]) + 1;
      entry.partial = true;
      fresh = await w.launchpadTrades(server, cfg, lp, p.token, { startLedger: from, endLedger: latest });
    }
    const v = Number(p.virtualReserve);
    for (const t of fresh as (typeof fresh[number] & { dex?: boolean; quote?: string | null })[]) {
      // pair swaps count only on the graduation pair (same quote asset as the curve)
      if (t.dex && t.quote !== p.quote) continue;
      if (entry.trades.some((x) => x.hash === t.hash && x.buy === t.buy && x.tokens === fmt(t.tokens))) continue;
      entry.trades.push({
        at: t.at,
        hash: t.hash,
        trader: t.trader,
        buy: t.buy,
        amount: fmt(t.amount),
        tokens: fmt(t.tokens),
        priceQuote: t.dex ? Number(t.quoteReserve) / Number(t.tokenReserve) : (v + Number(t.quoteReserve)) / Number(t.tokenReserve),
        dex: Boolean(t.dex),
      });
    }
    entry.last = latest;
    launchTradeCache.set(key, entry);
  }
  return entry;
}

/** On-chain logos as data: URIs. A logo can never change, so a found one is kept for good. */
const logoCache = new Map<string, { uri: string | null; at: number }>();
interface CourierToken {
  token: string;
  symbol: string;
  name: string;
  units: bigint;
  pool: RawPool;
}
/** Launchpad tokens held by an address that is not the vault (the courier). Only tokens the launchpad itself lists. */
async function launchTokensOn(network: NetworkName, server: unknown, cfg: unknown, address: string): Promise<CourierToken[]> {
  const lp = (w.LAUNCHPAD as Record<string, string | null>)[network];
  if (!lp) return [];
  const { items } = (await w.launchpadPools(server, cfg, lp)) as { items: RawPool[] };
  const held = (await w.launchBalances(server, items.map((p) => p.token), address)) as Record<string, bigint>;
  return items.filter((p) => (held[p.token] ?? 0n) > 0n).map((p) => ({ token: p.token, symbol: p.symbol, name: p.name, units: held[p.token], pool: p }));
}
/**
 * Before the courier changes: moves every token it holds (launchpad tokens included) into the
 * vault, so nothing is left on an address the wallet no longer shows. XLM is moved separately.
 */
async function courierTokensToVault(network: NetworkName, me: string, server: unknown, cfg: unknown, courier: { publicKey(): string }, vault: string): Promise<string[]> {
  const from = courier.publicKey();
  const base = ((await w.balances(server, cfg, from)) as { code: string; units: bigint; decimals: number; sac: string }[])
    .filter((b) => b.code !== 'XLM' && b.units > 0n)
    .map((b) => ({ contract: b.sac, units: b.units, text: `${fmt(b.units, b.decimals)} ${b.code}` }));
  const launch = (await launchTokensOn(network, server, cfg, from)).map((t) => ({ contract: t.token, units: t.units, text: `${fmt(t.units)} ${t.symbol}` }));
  const moved: string[] = [];
  for (const t of [...base, ...launch]) {
    const { hash } = (await w.courierTokenTransfer(server, cfg, courier, t.contract, vault, t.units)) as { hash: string };
    await pushHistory(network, me, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${t.text} from courier to vault`, ok: true });
    moved.push(t.text);
  }
  return moved;
}

/**
 * Classic assets on the courier that STEQ does not list (an imported wallet can hold any). They are
 * shown and named, never moved: the vault screens could not show them. No request is made for the
 * usual courier, which has no trustlines at all.
 */
async function unlistedOn(network: NetworkName, server: AnyServer, cfg: unknown, address: string): Promise<{ code: string; issuer: string | null; amount: string }[]> {
  let entry: { numSubEntries: number };
  try {
    entry = await server.getAccountEntry(address);
  } catch (e) {
    if (isMissing(e)) return [];
    throw e;
  }
  if (Number(entry.numSubEntries) === 0) return [];
  return unlistedAssets(await accountBalances(network, address), w.knownAssets(cfg) as { code: string; asset?: { issuer?: string } }[]);
}

/** Codes of the listed assets a courier has a trustline for (USDC alone when Horizon does not answer: the one every version could add). */
async function listedLines(network: NetworkName, cfg: unknown, address: string): Promise<string[]> {
  const lines = await accountBalances(network, address).catch(() => null);
  if (!lines) return ['USDC'];
  return (w.knownAssets(cfg) as { code: string; asset?: { issuer?: string } }[]).filter((a) => a.asset?.issuer && lines.some((l) => l.asset_code === a.code && l.asset_issuer === a.asset!.issuer)).map((a) => a.code);
}

/** Removes the empty trustlines STEQ adds to a courier, for USDC and other listed assets. Each one keeps 0.5 XLM on the account. */
async function dropEmptyLines(network: NetworkName, server: unknown, cfg: unknown, courier: { publicKey: () => string }) {
  const held = (await w.balances(server, cfg, courier.publicKey()).catch(() => [])) as { code: string; units: bigint }[];
  for (const code of await listedLines(network, cfg, courier.publicKey())) {
    if (!held.some((a) => a.code === code && BigInt(a.units ?? 0) > 0n)) await w.removeCourierTrustline(server, cfg, courier, code);
  }
}

/** The RPC client, from an untyped module. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyServer = any;

/** NFT collections with what `owner` holds in them: known ones, added ones and the ones seen arriving in events. */
async function findNfts(meta: Meta, network: NetworkName, server: AnyServer, cfg: unknown, owner: string) {
  const key = `nfts:${network}:${owner}`;
  const cached = ((await chrome.storage.local.get(key))[key] as { lastLedger: number; found: Record<string, number[]> } | undefined) ?? { lastLedger: 0, found: {} };
  let scanError = false;
  let more = false; // after a longer break the search catches up two days at a time
  try {
    const { scanner } = await net(network);
    const { got, upToDate } = await scanFrom<{ found: Record<string, number[]>; lastLedger: number; complete: boolean }>(scanner, cached.lastLedger, (range) => w.discoverNfts(scanner, cfg, owner, range));
    more = !upToDate;
    if (got) {
      for (const [c, ids] of Object.entries(got.found)) cached.found[c] = [...new Set([...(cached.found[c] ?? []), ...ids])].slice(-200);
      cached.lastLedger = got.lastLedger;
      await chrome.storage.local.set({ [key]: cached });
      scanError = !got.complete;
    }
  } catch {
    scanError = true; // the RPC refused the event query; added collections still load
  }
  const demo = (w.DEMO_NFT as Record<string, string>)[network] ?? null;
  const added = meta.nftCollections[network] ?? [];
  const lattice = (w.LATTICE_NFT as Record<string, string>)[network];
  const genesisV1 = (w.GENESIS_V1_NFT as Record<string, string>)[network];
  const genesis65 = (w.GENESIS_65_NFT as Record<string, string>)[network];
  const contracts = [...new Set([...(demo ? [demo] : []), ...(genesis65 ? [genesis65] : []), ...(genesisV1 ? [genesisV1] : []), ...(lattice ? [lattice] : []), ...added, ...Object.keys(cached.found)])].slice(0, 20);
  const results = await Promise.all(contracts.map((c) => w.nftCollection(server, cfg, c, owner, cached.found[c] ?? []).catch(() => null)));
  const ours = new Set([demo, genesis65, genesisV1, lattice].filter(Boolean) as string[]);
  const collections = results
    .map((r: unknown, i: number) => (r ? { ...(r as object), added: added.includes(contracts[i]), demo: contracts[i] === demo } : null))
    .filter((r: unknown): r is object => Boolean(r) && ((r as { tokens: unknown[] }).tokens.length > 0 || (r as { added: boolean }).added || (r as { demo: boolean }).demo));
  return { collections, ours, demo, scanError, more };
}

/**
 * NFTs that reached a courier are found in the nodes' events, which is by far the slowest part of a key change. This
 * brings that search up to date for every courier the active account has used, so it can run while the new words are
 * being written down.
 */
let courierSearch: Promise<unknown> = Promise.resolve();
async function searchCouriers(network: NetworkName): Promise<void> {
  const inUse = (await getMeta()).courierIndex[network];
  const used = (await couriersOnLedger(network)).filter((c) => c.index <= inUse).map((c) => c.address);
  const { scanner, cfg } = await net(network);
  type Seen = { lastLedger: number; found: Record<string, number[]> };
  for (let i = 0; i < used.length; i += w.NFT_OWNERS) {
    const some = used.slice(i, i + w.NFT_OWNERS);
    const keys = some.map((a) => `nfts:${network}:${a}`);
    const seen = async () => (await chrome.storage.local.get(keys)) as Record<string, Seen | undefined>;
    // two days of events at a time, as far back as the nodes remember
    for (let pass = 0; pass < 4; pass++) {
      const before = await seen();
      const dayAgo = Number((await scanner.getLatestLedger()).sequence) - FIRST_SCAN_LEDGERS;
      const last = Math.min(...keys.map((k) => before[k]?.lastLedger || dayAgo));
      const { got, upToDate } = await scanFrom<{ found: Record<string, Record<string, number[]>>; lastLedger: number; complete: boolean }>(scanner, last, (range) => w.discoverNftsOf(scanner, cfg, some, range));
      if (!got) break;
      const now = await seen(); // another search may have added to it meanwhile
      await chrome.storage.local.set(
        Object.fromEntries(
          some.map((a, j) => {
            const { lastLedger, found } = now[keys[j]] ?? { lastLedger: 0, found: {} };
            for (const [nft, ids] of Object.entries(got.found[a])) found[nft] = [...new Set([...(found[nft] ?? []), ...ids])].slice(-200);
            return [keys[j], { lastLedger: Math.max(lastLedger, got.lastLedger), found }];
          }),
        ),
      );
      if (upToDate || !got.complete) break;
    }
  }
}

/** NFTs someone sent to the courier (G) address. STEQ look-alikes are left out. */
async function courierNftsOf(meta: Meta, network: NetworkName, server: AnyServer, cfg: unknown, courier: string): Promise<CourierNft[]> {
  const { collections, ours } = await findNfts(meta, network, server, cfg, courier);
  return (collections as unknown as { contract: string; name: string; tokens: { id: number; uri: string | null }[] }[])
    .filter((c) => ours.has(c.contract) || !/steq/i.test(c.name ?? ''))
    .flatMap((c) => c.tokens.map((k) => ({ contract: c.contract, name: c.name, id: k.id, uri: k.uri })));
}

/**
 * Before the courier changes: moves its NFTs into the vault. One that cannot be moved (a scam
 * contract, for example) never blocks the change; it is returned in `left`. The moves have a
 * total budget and never use up `keep`, the XLM the next courier needs to pay fees.
 */
async function courierNftsToVault(
  network: NetworkName,
  me: string,
  server: AnyServer,
  cfg: unknown,
  courier: { publicKey(): string },
  vault: string,
  keep: bigint,
  known?: CourierNft[],
): Promise<{ moved: string[]; left: string[] }> {
  const out = { moved: [] as string[], left: [] as string[] };
  const nfts = known ?? (await courierNftsOf(await getMeta(), network, server, cfg, courier.publicKey()).catch(() => []));
  const start = nfts.length ? ((await w.spendableXlm(server, courier.publicKey())) as bigint) : 0n;
  let spent = 0n; // counted here: a node a few seconds behind would still show the old balance
  for (const n of nfts) {
    const label = `${n.name.slice(0, 60)} #${n.id}`;
    try {
      const maxFee = network === 'testnet' ? undefined : (w.nftMoveAllowance({ spendable: start - spent, keep, spent }) as bigint); // testnet's money is free
      if (maxFee === 0n) {
        out.left.push(label);
        continue;
      }
      const { hash, feeCharged } = (await w.courierNftTransfer(server, cfg, courier, n.contract, vault, n.id, { maxFee })) as { hash: string; feeCharged: bigint | null };
      spent += feeCharged ?? maxFee ?? 0n;
      await pushHistory(network, me, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${label} from courier to vault`, ok: true });
      out.moved.push(label);
    } catch {
      out.left.push(label);
    }
  }
  return out;
}

async function logosOf(network: NetworkName, server: unknown, tokens: string[], fresh = false): Promise<Record<string, string | null>> {
  const logos = (w.LAUNCHPAD as Record<string, string | null>)[network];
  const out: Record<string, string | null> = {};
  if (!logos) return out;
  const want = tokens.filter((t) => {
    const hit = logoCache.get(`${network}:${t}`);
    if (hit && !fresh && (hit.uri || Date.now() - hit.at < 60_000)) {
      out[t] = hit.uri;
      return false;
    }
    return true;
  });
  if (want.length) {
    const got = (await w.launchLogos(server, logos, want).catch(() => ({}))) as Record<string, Uint8Array | null>;
    for (const t of want) {
      const b = got[t];
      const mime = b ? (w.logoMime(b) as string | null) : null;
      const uri = b && mime ? `data:${mime};base64,${bytesToBase64(b)}` : null;
      logoCache.set(`${network}:${t}`, { uri, at: Date.now() });
      out[t] = uri;
    }
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A logo the contract will take: a PNG, JPEG, GIF or WebP of at most LAUNCH_LOGO_MAX_BYTES. Returns it as base64. */
function checkLogo(b64: string): string {
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(String(b64));
  } catch {
    throw new Error('the logo could not be read');
  }
  if (bytes.length > (w.LAUNCH_LOGO_MAX_BYTES as number)) throw new Error(`the logo must be at most ${(w.LAUNCH_LOGO_MAX_BYTES as number) / 1024} KB`);
  if (!w.logoMime(bytes)) throw new Error('the logo must be a PNG, JPEG, GIF or WebP image');
  return String(b64);
}

/**
 * Description and links for a launch: trimmed, within the contract's limits, and links
 * only as https:// (X and Telegram may also be given as @handle).
 */
function checkInfo(raw: unknown): Record<'description' | 'website' | 'x' | 'telegram' | 'other', string> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const text = (k: string) => String(r[k] ?? '').trim().replace(/\s+/g, ' ');
  const description = text('description');
  if (description.length > (w.LAUNCH_MAX_DESCRIPTION as number)) throw new Error(`the description is at most ${w.LAUNCH_MAX_DESCRIPTION} characters`);
  const link = (k: string, label: string, handle?: (h: string) => string) => {
    let v = text(k);
    if (!v) return '';
    if (handle && /^@?[A-Za-z0-9_]{2,32}$/.test(v)) v = handle(v.replace(/^@/, ''));
    if (!/^https:\/\/[^\s<>"']+$/.test(v)) throw new Error(`${label} must be an https:// link`);
    if (v.length > (w.LAUNCH_MAX_LINK as number)) throw new Error(`${label} is at most ${w.LAUNCH_MAX_LINK} characters`);
    return v;
  };
  return {
    description,
    website: link('website', 'the website'),
    x: link('x', 'the X link', (h) => `https://x.com/${h}`),
    telegram: link('telegram', 'the Telegram link', (h) => `https://t.me/${h}`),
    other: link('other', 'the other link'),
  };
}

/** Two byte strings from a decoded call and from us are the same. */
function sameBytes(got: unknown, want: Uint8Array): boolean {
  if (!(got instanceof Uint8Array)) return want.length === 0 && (got === undefined || got === null);
  return got.length === want.length && got.every((x, i) => x === want[i]);
}

// ---------- vault key rotation ----------

/** A key change in progress: the new words exist only here until the vault switches to them. */
const rotations = new Map<string, { phrase: string; network: NetworkName; accountId: string; createdAt: number }>();
const ROTATION_TTL_MS = 15 * 60_000;
/** Forgets key changes that were started but never finished once they expire. */
function pruneRotations() {
  const now = Date.now();
  for (const [id, r] of rotations) if (now - r.createdAt > ROTATION_TTL_MS) rotations.delete(id);
}
setInterval(pruneRotations, 60_000);
const ROTATION_GONE = 'this key change was open for too long, start again. The new words you saw open nothing: if you wrote them down, throw that paper away';

// The window of a key change keeps a line open to this worker, which also keeps the worker awake. When the window
// goes away before the change was sent, its new words are forgotten.
chrome.runtime.onConnect.addListener((port) => {
  const id = /^rotation:(.+)$/.exec(port.name)?.[1];
  if (!id || port.sender?.id !== chrome.runtime.id || !port.sender.url?.startsWith(chrome.runtime.getURL(''))) return port.disconnect();
  port.onDisconnect.addListener(() => void rotations.delete(id));
});

/** True when an authorized call tree reaches the vault directory (never allowed for websites). */
function touchesDirectory(decoded: Decoded, network: string): boolean {
  const dir = (w.DIRECTORY as Record<string, string | null>)[network];
  return Boolean(dir) && w.touchesContract(decoded, dir);
}

/** A key change, as far as it matters to what stays on the old words. */
interface MovingAway {
  accountId: string;
  index: number;
  network: NetworkName;
  vault: string;
  /** the courier in use: this one and the earlier ones are emptied */
  courier: number;
  /** the vaults of this account that this browser knows */
  known?: Record<NetworkName, string | null>;
}

/**
 * What else a seed's words control besides the vault that moves away from them, so that nobody throws a paper away that
 * still opens something.
 *  - `keep`: the other accounts here, and vaults that are not in the list: on the other network, or of accounts that
 *    were removed from this browser or made in another one.
 *  - `money`: XLM on accounts that belong to none of these, such as a courier that was paid on mainnet before it had a
 *    vault there, or another account of the wallet the words came from.
 *  - `unsure`: the networks that did not answer.
 */
async function stillOnWords(seedId: string, moved: MovingAway): Promise<{ keep: string[]; money: string[]; unsure: NetworkName[] }> {
  const accounts = accountsSynced(await getMeta()).filter((a) => a.seedId === seedId && a.id !== moved.accountId);
  const keep = accounts.map((a) => a.name);
  const money: string[] = [];
  const unsure: NetworkName[] = [];
  const listed = new Set(accounts.map((a) => a.index));
  const s = await seedFor(seedId);
  const keys = Array.from({ length: Math.max(10, moved.index + 1, ...accounts.map((a) => a.index + 1)) }, (_, i) => (vaultKeys(s, i) as { publicKey: Uint8Array }).publicKey);
  for (const network of ['mainnet', 'testnet'] as const) {
    const factory = FACTORY[network];
    if (!factory) continue;
    const here = network === moved.network;
    try {
      const { server, cfg } = await net(network);
      const vaults = new Map<string, number>(); // address, and the number of the key that controls it
      ((await w.vaultStates(server, cfg, factory, keys)) as { vault: string; state: string }[]).forEach(({ vault, state }, i) => state === 'ours' && vaults.set(vault, i));
      // A vault whose key was changed to these words keeps the address it got from others: the directory knows it.
      // Only their first key is ever used for that.
      const changed = (await w.findVaultsByKey(server, cfg, keys[0])) as { vaults: string[]; restore: unknown };
      if (changed.restore) unsure.push(network);
      for (const vault of changed.vaults) vaults.set(vault, 0);
      const mine = moved.known?.[network];
      if (mine && !vaults.has(mine)) {
        const key = (await w.vaultPublicKey(server, cfg, mine)) as Uint8Array | null | undefined;
        if (key && bytesToHex(key) === bytesToHex(keys[moved.index])) vaults.set(mine, moved.index);
      }
      vaults.delete(moved.vault);
      for (const [vault, i] of vaults) if (!listed.has(i)) keep.push(i === moved.index ? `your ${network} vault (${short(vault)})` : `a ${network} vault that is not in your account list (${short(vault)})`);

      if (!here && network === 'testnet') continue; // free test money is not worth a paper
      // a vault that was named stands for its courier too
      const named = new Set([...listed, ...vaults.values()]);
      const loose = keys.flatMap((_, i) => (i === moved.index || named.has(i) ? [] : [courierKeypair(s, i * COURIER_STRIDE).publicKey() as string]));
      const own = here ? (await couriersOf(network, seedId, moved.index, 0, moved.courier)).filter((c) => c.index > moved.courier) : named.has(moved.index) ? [] : await couriersOf(network, seedId, moved.index);
      for (const c of [...own, ...((await readCouriers(server, loose)) as Courier[])]) money.push(`${fmt(c.balance)} XLM on ${short(c.address)}${here ? '' : ` (${network})`}`);
    } catch {
      unsure.push(network);
    }
  }
  return { keep, money, unsure: [...new Set(unsure)] };
}

/** True while this worker is changing a key itself. */
let changingKey = false;

/** The new words are not needed after all: the vault still answers to the old ones. */
async function dropRotation(r: Rotating) {
  const { extraKeystores } = await chrome.storage.local.get('extraKeystores');
  const extras = { ...((extraKeystores ?? {}) as Record<string, unknown>) };
  delete extras[r.seedId];
  await changeMeta((now) => ({ rotating: null, seedAddr: without(now.seedAddr, r.seedId) }));
  await chrome.storage.local.set({ extraKeystores: extras });
  await keepOnlySeeds([activeAccount(await getMeta()).seedId]);
}
const without = <T,>(record: Record<string, T> | undefined, key: string) => Object.fromEntries(Object.entries(record ?? {}).filter(([k]) => k !== key));

/**
 * Leaves a courier of the old words for good. Its tokens and NFTs go into the vault, which the new key controls by now,
 * its XLM to the new courier, and then it is closed, so that its account reserve moves too and the old paper holds
 * nothing of it any more. Every step looks at the ledger first, so this can be run again. `still` names what is left on
 * it: nothing once it is closed. A courier that cannot pay for moving its tokens and NFTs asks the new one with `lend`;
 * that XLM comes back when it is closed.
 */
async function leaveCourier(
  network: NetworkName,
  me: string,
  server: AnyServer,
  cfg: unknown,
  from: { publicKey(): string },
  to: { publicKey(): string },
  vault: string,
  what: string,
  lend: (to: string) => Promise<bigint>,
): Promise<{ units: bigint; still: string[] }> {
  const address = from.publicKey();
  let units = 0n;
  let lent = 0n;
  let closed = false;
  let launch: CourierToken[] = [];
  let nfts: string[] = [];
  let unlisted: { code: string; amount: string }[] = [];
  const holds = async () => ((await w.balances(server, cfg, address)) as { code: string; units: bigint; decimals: number }[]).filter((a) => BigInt(a.units ?? 0) > 0n);
  const arrived = async (moved: { hash: string; units: bigint } | null, say: (xlm: string) => string) => {
    if (!moved) return;
    const own = moved.units > lent ? moved.units - lent : 0n;
    lent = 0n;
    units += own;
    await pushHistory(network, me, { at: Date.now(), kind: 'courier', hash: moved.hash, summary: say(fmt(own)), ok: true });
  };
  const pay = async () => arrived((await w.moveCourierXlm(server, cfg, from, to.publicKey())) as { hash: string; units: bigint } | null, (xlm) => `Moved ${xlm} XLM from ${what} to the new one`);
  try {
    const ready = (await w.accountXlm(server, cfg, to.publicKey())) as bigint | null; // null as long as nobody has opened it
    const found = await courierNftsOf(await getMeta(), network, server, cfg, address).catch(() => []);
    const more = found.length > 0 || (await holds()).some((a) => a.code !== 'XLM') || (await launchTokensOn(network, server, cfg, address)).length > 0;
    if (more && ready !== null && ((await w.spendableXlm(server, address)) as bigint) < 10_000_000n) lent = await lend(address);
    // tokens first, into the vault
    if (more) await courierTokensToVault(network, me, server, cfg, from, vault).catch(() => []);
    launch = more ? await launchTokensOn(network, server, cfg, address) : [];
    nfts = (await courierNftsToVault(network, me, server, cfg, from, vault, (ready ?? 0n) >= 15_000_000n ? 0n : 20_000_000n, found)).left;
    unlisted = await unlistedOn(network, server, cfg, address).catch(() => []);
    if (ready === null) await pay(); // a courier can only be closed into one that exists
    await dropEmptyLines(network, server, cfg, from); // a trustline would block closing it
    if (!launch.length && !nfts.length && !unlisted.length) {
      const end = (await w.closeCourierInto(server, cfg, from, to.publicKey())) as { hash: string; units: bigint } | null;
      closed = end !== null;
      await arrived(end, (xlm) => `Closed ${what}, its last ${xlm} XLM moved to the new one`);
    }
    if (!closed && ready !== null) await pay(); // it has to stay: then at least what it can spare
  } catch {
    /* the key change is done; what is still on this courier is named */
  }
  if (closed) return { units, still: [] }; // a node a few seconds behind would still show its old balance
  const left = await holds().then(
    (all) => all.map((a) => `${fmt(BigInt(a.units), a.decimals)} ${a.code}`),
    () => ['an amount STEQ could not read'],
  );
  return { units, still: [...left, ...launch.map((t) => `${fmt(t.units)} ${t.symbol}`), ...unlisted.map((a) => `${a.amount} ${a.code}`), ...nfts] };
}

/**
 * Everything that follows once the vault answers to the new words. Each step looks at the ledger first, so this can
 * be run again after the browser was closed in the middle of it.
 */
async function finishRotation(r: Rotating): Promise<RotationResult> {
  const { network, vault, accountId } = r;
  const { server, cfg } = await net(network);
  const s2 = await seedFor(r.seedId);
  const nk = vaultKeys(s2, 0) as { publicKey: Uint8Array; secretKey: Uint8Array };
  const newCourier = courierKeypair(s2, 0);
  const courier = courierKeypair(await seedFor(r.oldSeedId), r.oldIndex * COURIER_STRIDE + r.oldCourierIndex);
  for (let i = 0; bytesToHex(((await w.vaultPublicKey(server, cfg, vault)) as Uint8Array | null) ?? new Uint8Array()) !== r.newKey; i++) {
    if (i >= 10) throw new Error(`the key change was sent (${r.hash}) but the vault does not report the new key yet; STEQ finishes it by itself as soon as it does`);
    await new Promise((done) => setTimeout(done, 1500)); // the node may be a ledger behind
  }
  // 1. record the vault under the new key in the vault directory, so the new words alone find it
  const listed = async () => ((await w.findVaultsByKey(server, cfg, nk.publicKey)) as { vaults: string[] }).vaults.includes(vault);
  let registered = await listed().catch(() => false);
  try {
    const func = registered ? null : w.directoryRegisterCall(cfg, vault);
    if (func) {
      const reg = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
      if (!matchesExpectedCalls(reg.calls, [{ contract: (w.DIRECTORY as Record<string, string>)[network], fn: 'register', args: [vault] }])) throw new Error('unexpected directory authorization');
      const { hash } = await w.sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: nk.secretKey, hostFnXdr: reg.hostFnXdr, authXdr: reg.authXdr });
      registered = await listed();
      if (registered) await pushHistory(network, accountId, { at: Date.now(), kind: 'send', hash, summary: 'Vault recorded in the vault directory under the new key', ok: true });
    }
  } catch {
    /* the key change is done; the restore screen can still add the vault by address */
  }
  // 2. point this account, and the accounts made from now on, at the new words
  await changeMeta((now) => ({
    ...accountPatch(now, accountId, () => ({ seedId: r.seedId, index: 0, courierIndex: { testnet: 0, mainnet: 0 }, vault: { testnet: null, mainnet: null, [network]: vault } })),
    ...(mainSeedOf(now) === r.oldSeedId && { mainSeed: r.seedId }),
  }));
  keyLooks.clear();
  pending.clear();
  // 3. the couriers came from the old words: the one in use, and those the wallet rotated away from before. All of them
  // are emptied into the vault and the new courier and then closed. The one with the most XLM goes first: it opens the
  // new courier, which the others are closed into.
  await Promise.race([courierSearch, new Promise((done) => setTimeout(done, 90_000))]);
  const missed: NetworkName[] = [];
  const old = await couriersOf(network, r.oldSeedId, r.oldIndex, 0, r.oldCourierIndex).then(
    (all) => all.filter((c) => c.index <= r.oldCourierIndex).sort((a, b) => (a.balance < b.balance ? 1 : -1)),
    () => (missed.push(network), [{ index: r.oldCourierIndex, address: courier.publicKey() as string }]),
  );
  let movedUnits = 0n;
  let leftover: string | null = null;
  const stuck: string[] = [];
  const oldSeed = await seedFor(r.oldSeedId);
  // the new courier signs these loans, so they are made one after the other
  let loans: Promise<bigint> = Promise.resolve(0n);
  const lend = (to: string) =>
    (loans = loans
      .then(async () => {
        if (((await w.spendableXlm(server, newCourier.publicKey())) as bigint) < 15_000_000n) return 0n;
        await w.payCourier(server, cfg, newCourier, to, 10_000_000n);
        return 10_000_000n;
      })
      .catch(() => 0n));
  const leave = async ({ index, address }: { index: number; address: string }) => {
    const inUse = index === r.oldCourierIndex;
    const from = inUse ? courier : courierKeypair(oldSeed, r.oldIndex * COURIER_STRIDE + index);
    const { units, still } = await leaveCourier(network, accountId, server, cfg, from, newCourier, vault, inUse ? 'the old courier' : 'an earlier courier', lend);
    movedUnits += units;
    if (still.length && inUse) leftover = still.join(', ');
    else if (still.length) stuck.push(`${still.join(', ')} on ${short(address)}`);
  };
  if (old.length) await leave(old[0]);
  await Promise.all(old.slice(1).map(leave));
  const { keep, money, unsure } = await stillOnWords(r.oldSeedId, { accountId, index: r.oldIndex, network, vault, courier: r.oldCourierIndex, known: r.known });
  const result: RotationResult = {
    network,
    vault,
    hash: r.hash!,
    movedXlm: fmt(movedUnits),
    courier: newCourier.publicKey(),
    oldCourier: courier.publicKey(),
    leftover,
    registered,
    keep,
    money: [...stuck, ...money],
    unsure: [...new Set([...missed, ...unsure])],
  };
  await pushHistory(network, accountId, { at: Date.now(), kind: 'send', hash: r.hash!, summary: 'Vault key changed to new words (same vault address)', ok: true }, () => ({ rotating: null, rotated: { done: result } }));
  await keepOnlySeeds([activeAccount(await getMeta()).seedId]);
  return result;
}

/** Brings a key change to its end that was interrupted: by a closed browser, a power cut or nodes that did not answer. */
async function settleRotation(): Promise<void> {
  const { rotating: r } = await getMeta();
  if (!r || changingKey) return;
  changingKey = true;
  try {
    const { server, cfg } = await net(r.network);
    // without a hash it never left this browser
    const said = r.hash ? (((await lookUp(server, r).catch(() => null)) as { status: string } | null)?.status ?? 'OPEN') : 'NEVER';
    if (said === 'OPEN') return;
    // whatever the nodes remember, the vault itself says which words it answers to
    const key = (await w.vaultPublicKey(server, cfg, r.vault).catch(() => null)) as Uint8Array | null;
    if (!key) return;
    if (said === 'SUCCESS' || bytesToHex(key) === r.newKey) await finishRotation(r);
    else {
      await dropRotation(r);
      await setMeta({ rotated: { done: null } });
    }
  } catch {
    /* looked at again with the next refresh */
  } finally {
    changingKey = false;
  }
}

// ---------- marketplace helpers ----------

interface RawListing {
  id: string;
  seller: string;
  nft: string;
  tokenId: number;
  payToken: string;
  price: bigint;
  listedAt: number;
}
const uriCache = new Map<string, string>();
const collectionCache = new Map<string, { name: string; symbol: string } | null>();

/** Collections STEQ ships itself (STEQ Genesis, old and new, and the testnet Lattice). */
function knownCollections(network: NetworkName): Set<string> {
  const pick = (m: unknown) => (m as Record<string, string | undefined>)[network];
  return new Set([pick(w.DEMO_NFT), pick(w.GENESIS_65_NFT), pick(w.GENESIS_V1_NFT), pick(w.LATTICE_NFT)].filter(Boolean) as string[]);
}

async function collectionInfo(server: unknown, cfg: unknown, network: NetworkName, contract: string): Promise<{ name: string; symbol: string } | null> {
  const key = `${network}:${contract}`;
  if (!collectionCache.has(key)) {
    const [name, symbol] = await Promise.all([w.readCall(server, cfg, contract, 'name').catch(() => undefined), w.readCall(server, cfg, contract, 'symbol').catch(() => undefined)]);
    collectionCache.set(key, typeof name === 'string' ? { name, symbol: typeof symbol === 'string' ? symbol : '' } : null);
  }
  return collectionCache.get(key)!;
}

// ---------- dApps (SEP-43, window.steq) ----------
//
// Websites reach the wallet only through the content script. Each signing
// request opens an approval window that shows the decoded call; nothing is
// signed until the user approves there. Websites can never get the courier's
// authorization, never call the vault contract itself, and never pick the fee.

class DappError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}
const USER_REJECTED = -4;
const INVALID = -3;

type DappMethod = 'connect' | 'signTransaction' | 'signAuthEntry' | 'signMessage';

interface DappRequest {
  id: string;
  origin: string;
  method: DappMethod;
  params: Record<string, unknown>;
  network: NetworkName;
  /** the account that was active when the site asked: no other one ever answers */
  accountId: string;
  createdAt: number;
  windowId?: number;
  /** what the site waits for */
  answer?: Promise<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: DappError) => void;
  /** set by dappPrepare, used by dappDecide */
  prepared?: { hostFnXdr?: string; authXdr?: string[]; preimageXdr?: string; message?: string; summary?: string; maxFee?: bigint; permissions?: Permission[] };
}
const dappRequests = new Map<string, DappRequest>();
const DAPP_TTL_MS = 5 * 60_000;
const MAX_PENDING_PER_SITE = 3;

const NETWORK_NAME: Record<NetworkName, string> = { mainnet: 'PUBLIC', testnet: 'TESTNET' };

async function getSites(): Promise<Record<string, { connectedAt: number }>> {
  const { dappSites } = await chrome.storage.local.get('dappSites');
  return (dappSites as Record<string, { connectedAt: number }>) ?? {};
}

async function setSites(sites: Record<string, { connectedAt: number }>) {
  await chrome.storage.local.set({ dappSites: sites });
}

/** When the user last said no to each site: by the button, by closing the window or by not answering. */
async function refusals(): Promise<Record<string, number>> {
  return ((await chrome.storage.session.get('dappRefused')).dappRefused as Record<string, number> | undefined) ?? {};
}

/** The user said no: the site's next window has to wait until the user is active on its page again. */
async function refuse(r: DappRequest, why: string) {
  await chrome.storage.session.set({ dappRefused: { ...(await refusals()), [r.origin]: Date.now() } });
  r.reject(new DappError(USER_REJECTED, why));
}

function finishDapp(id: string) {
  const r = dappRequests.get(id);
  dappRequests.delete(id);
  if (r?.windowId !== undefined) chrome.windows.remove(r.windowId).catch(() => undefined);
  return r;
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const r of dappRequests.values()) {
    if (r.windowId === windowId) {
      dappRequests.delete(r.id);
      void refuse(r, 'the user closed the STEQ window');
    }
  }
});

/**
 * Checks the wallet password with the same attempt limit as unlocking, so a
 * screen that asks for the password (show words, key change, reset...) cannot be
 * used to guess it faster than the lock screen.
 */
async function checkPassword(box: unknown, password: string): Promise<string> {
  const meta = await getMeta();
  if (meta.failed.until > Date.now()) {
    throw new Error(`too many attempts, try again in ${Math.ceil((meta.failed.until - Date.now()) / 1000)} s`);
  }
  try {
    const plain = (await open(box, password)) as string;
    if (meta.failed.count) await setMeta({ failed: { count: 0, until: 0 } });
    return plain;
  } catch (e) {
    const count = meta.failed.count + 1;
    const until = count >= 5 ? Date.now() + 30_000 * 2 ** Math.min(count - 5, 6) : 0;
    await setMeta({ failed: { count, until } });
    throw e;
  }
}

/**
 * Why an NFT collection that is not one of STEQ's own looks like spam, or null.
 * Anyone can send an NFT to any address, so the wallet checks what arrives:
 * - a name that uses the STEQ brand, from a contract that is not STEQ's;
 * - a transfer that asks the vault to authorize more than the transfer itself
 *   (found by simulating a send to a random address), the trick used to slip a
 *   hidden payment into "send this NFT". Sending such an NFT is refused anyway.
 * Results are kept for 6 hours per contract.
 */
const SPAM_TTL_MS = 6 * 60 * 60_000;
async function spamCheck(
  network: NetworkName,
  server: unknown,
  cfg: unknown,
  vault: string,
  col: { contract: string; name: string; tokens: { id: number }[] },
): Promise<string | null> {
  if (/steq/i.test(col.name ?? '')) return `Uses the STEQ name but is not a STEQ collection.`;
  const key = `nftspam:${network}:${col.contract}`;
  const cached = (await chrome.storage.local.get(key))[key] as { reason: string | null; at: number } | undefined;
  if (cached && Date.now() - cached.at < SPAM_TTL_MS) return cached.reason;
  const tokenId = col.tokens[0]?.id;
  if (tokenId === undefined) return null;
  let reason: string | null = null;
  try {
    const { courier } = await keysFor(network);
    const probe = Keypair.random().publicKey();
    const func = w.nftCall(col.contract, 'transfer', [new Address(vault).toScVal(), new Address(probe).toScVal(), xdr.ScVal.scvU32(tokenId)]);
    const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
    if (prep.calls.length && !matchesExpectedCalls(prep.calls, [{ contract: col.contract, fn: 'transfer', args: [vault, probe, tokenId] }])) {
      reason = 'Sending it would also ask your vault to authorize something else, such as a hidden payment. This is a known scam.';
    }
  } catch {
    return null; // could not tell (locked, network error, or the transfer itself fails): not marked
  }
  await chrome.storage.local.set({ [key]: { reason, at: Date.now() } });
  return reason;
}

const marketSpamCache = new Map<string, { reason: string | null; at: number }>();
/**
 * Why a marketplace collection looks like spam, or null (see spamCheck for the vault's
 * own NFTs). Besides the STEQ-name check, it simulates buying one listing with this
 * vault, exactly as a purchase would: if the NFT contract makes the purchase ask for
 * more than the price (such as a hidden payment), the collection is marked. Only
 * runs when the vault holds enough to pay; otherwise the purchase check still guards.
 */
async function marketSpam(
  network: NetworkName,
  server: unknown,
  cfg: unknown,
  market: string,
  vault: string,
  name: string,
  l: { id: string; nft: string; seller: string; payToken: string; price: bigint } | undefined,
): Promise<string | null> {
  if (/steq/i.test(name)) return 'Uses the STEQ name but is not a STEQ collection.';
  if (!l || l.seller === vault) return null;
  const key = `${network}:${l.nft}`;
  const hit = marketSpamCache.get(key);
  if (hit && Date.now() - hit.at < SPAM_TTL_MS) return hit.reason;
  let reason: string | null = null;
  try {
    if (((await w.tokenBalance(server, cfg, l.payToken, vault)) as bigint) < l.price) return null;
    const { courier } = await keysFor(network);
    const func = w.marketCalls.buy(market, { vault, id: l.id, payToken: l.payToken, price: l.price });
    const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
    const expected = [{ contract: market, fn: 'buy', args: [vault, l.id, l.payToken, l.price], subs: [{ contract: l.payToken, fn: 'transfer', args: [vault, l.seller, l.price] }] }];
    if (!matchesExpectedCalls(prep.calls, expected)) reason = 'Buying it would also take more than the price from your vault (a hidden payment). This is a known scam.';
  } catch (e) {
    if (!/also needs a signature/.test(String((e as Error)?.message))) return null; // could not tell
    reason = 'Buying it would need signatures STEQ cannot give. This looks like a scam.';
  }
  marketSpamCache.set(key, { reason, at: Date.now() });
  return reason;
}

/** Adds a warning when the maximum network fee is unusually high (above 0.25 XLM). `because`: a known reason for up to 1 XLM. */
async function withFeeWarning(warnings: string[], maxFee: bigint, network: NetworkName, because?: string): Promise<string[]> {
  if (maxFee <= HIGH_FEE_STROOPS) return warnings;
  if ((await testnetTimes(network)) > CROWDED) {
    return [`Stellar's testnet is overfull right now, so its fees are far above normal: up to ${fmt(maxFee)} XLM here, which is free test money. Mainnet is not affected: usual vault transactions cost well under 0.1 XLM there.`, ...warnings];
  }
  if (because && maxFee <= 4n * HIGH_FEE_STROOPS) return [`${because}: up to ${fmt(maxFee)} XLM, paid by your courier. Later ones cost well under 0.1 XLM.`, ...warnings];
  return [`The network fee is unusually high: up to ${fmt(maxFee)} XLM, paid by your courier. Usual vault transactions cost well under 0.1 XLM. Only continue if you expect this.`, ...warnings];
}

/** Prices this many times above normal are worth a word to the user. */
const CROWDED = 10;
let crowd = { at: 0, times: 1 };
/** How many times above normal testnet's prices are right now (core/testnet.mjs). Always 1 on mainnet, which is never asked. */
async function testnetTimes(network: NetworkName): Promise<number> {
  if (network !== 'testnet') return 1;
  if (Date.now() - crowd.at > 5 * 60_000) {
    const { server } = await net(network);
    crowd = { at: Date.now(), times: (await rentTimes(server).catch(() => crowd.times)) as number };
  }
  return crowd.times;
}

/**
 * The fee ceiling for a confirmation: what the preview showed, or a higher fee the
 * user accepted after being told the fee went up (never above 100 XLM on mainnet).
 */
function approvedFee(shown: bigint | undefined, req: unknown, network: NetworkName): bigint | undefined {
  const accept = (req as { acceptFee?: unknown }).acceptFee;
  if (typeof accept === 'string' && /^\d{1,13}$/.test(accept)) {
    const v = BigInt(accept);
    if (v <= (network === 'testnet' ? (TESTNET_FEE_CAP_STROOPS as bigint) : 1_000_000_000n) && (shown === undefined || v > shown)) return v;
  }
  return shown;
}

/**
 * What the user confirmed, taken out of the reviews so that it can be used only once.
 */
async function confirmed(id: string, kind: Pending['kind']): Promise<Pending> {
  const p = pending.get(id);
  pending.delete(id);
  const [what, again] = kind === 'swap' ? ['quote', 'get a new quote'] : ['preview', 'review it again'];
  if (!p || p.kind !== kind || Date.now() - p.createdAt > p.ttlMs) throw new Error(`this ${what} expired, ${again}`);
  if ((await getMeta()).network !== p.network) throw new Error(`the network changed, ${again}`);
  return p;
}

/**
 * Signs and sends a confirmed review. When nothing was sent after all (the fee went above what was approved, an
 * earlier transaction is still on its way, or the network did not take it), the review is kept: the user can
 * press the button again.
 */
async function sendConfirmed(me: string, req: { id: string }, p: Pending, note: Partial<Note> = {}, said?: (sent: Sent) => string) {
  const { courier, vk } = await keysFor(p.network);
  const { server, cfg } = await net(p.network);
  try {
    return await sendNoted(
      { network: p.network, accountId: me, courier: courier.publicKey(), kind: 'send', summary: p.summary, ...note },
      (onSend) => w.sendPreparedVaultTx(server, cfg, { courier, vault: p.vault, mlDsaSecret: vk.secretKey, hostFnXdr: p.hostFnXdr, authXdr: p.authXdr, maxFee: approvedFee(p.maxFee, req, p.network), onSend }),
      said,
    );
  } catch (e) {
    if (e instanceof FeeTooHighError || e instanceof StillOpenError || e instanceof NotTakenError) pending.set(req.id, p);
    throw e;
  }
}

/**
 * Opens the approval window and waits for the user's answer. `input` is when the user last clicked or typed on the
 * site's page. After a no, a site gets its next window only once that has happened again, so it cannot keep opening
 * windows by itself.
 */
async function askUser(origin: string, method: DappMethod, params: Record<string, unknown>, input: number): Promise<unknown> {
  const meta = await getMeta();
  const refusedAt = (await refusals())[origin] ?? 0;
  // nothing waits from here until the request is in the list, so requests made at the same moment see each other
  if (input <= refusedAt) throw new DappError(USER_REJECTED, 'the user said no to the last request; STEQ opens the next window after the user clicks on the page');
  const open = [...dappRequests.values()].filter((r) => r.origin === origin);
  const twin = method === 'connect' && open.find((r) => r.method === 'connect' && r.network === meta.network && r.accountId === activeAccount(meta).id);
  if (twin) {
    if (input > twin.createdAt && twin.windowId !== undefined) void chrome.windows.update(twin.windowId, { focused: true }).catch(() => undefined);
    return twin.answer;
  }
  if (open.length >= MAX_PENDING_PER_SITE) throw new DappError(INVALID, 'too many open requests from this site');
  const id = crypto.randomUUID();
  let req!: DappRequest;
  const answer = new Promise((resolve, reject) => {
    req = { id, origin, method, params, network: meta.network, accountId: activeAccount(meta).id, createdAt: Date.now(), resolve, reject };
    dappRequests.set(id, req);
    setTimeout(() => {
      if (dappRequests.has(id)) {
        finishDapp(id);
        void refuse(req, 'the request timed out');
      }
    }, DAPP_TTL_MS);
    chrome.windows
      .create({ url: chrome.runtime.getURL(`approve.html?id=${id}`), type: 'popup', width: 420, height: 700, focused: true })
      .then((win) => {
        req.windowId = win?.id;
      })
      .catch(() => {
        dappRequests.delete(id);
        reject(new DappError(-1, 'could not open the STEQ window'));
      });
  });
  req.answer = answer;
  return answer;
}

function checkOpts(opts: unknown, network: NetworkName, vault: string | null) {
  const o = (opts ?? {}) as { networkPassphrase?: string; address?: string };
  const passphrase = (networkConfig(network) as { passphrase: string }).passphrase;
  if (o.networkPassphrase && o.networkPassphrase !== passphrase) {
    throw new DappError(INVALID, `STEQ is on ${network}; switch the network in STEQ or in the site`);
  }
  if (o.address && vault && o.address !== vault) throw new DappError(INVALID, 'STEQ can only sign for its active vault');
}

/** A request from a web page (through the content script). `origin` comes from Chrome and `input` from the content script, not from the page. */
async function handleDapp(origin: string, method: string, params: Record<string, unknown>, input: number): Promise<unknown> {
  const meta = await getMeta();
  const network = meta.network;
  const vault = meta.vault[network];
  const sites = await getSites();
  const connected = Boolean(sites[origin]);
  switch (method) {
    case 'getAddress': {
      if (connected && vault) return { address: vault };
      if (params.skipRequestAccess) throw new DappError(USER_REJECTED, 'this site is not connected to STEQ');
      return askUser(origin, 'connect', {}, input);
    }
    case 'disconnect': {
      delete sites[origin];
      await setSites(sites);
      return null;
    }
  }
  if (!connected) throw new DappError(USER_REJECTED, 'connect this site to STEQ first (getAddress)');
  switch (method) {
    case 'getNetwork':
      return { network: NETWORK_NAME[network], networkPassphrase: (networkConfig(network) as { passphrase: string }).passphrase };
    case 'getPublicKey': {
      if (!vault) throw new DappError(INVALID, 'no vault yet');
      const { server, cfg } = await net(network);
      const pk = (await w.readCall(server, cfg, vault, 'public_key')) as Uint8Array | undefined;
      if (!pk) throw new DappError(-2, 'could not read the vault public key');
      return { publicKey: btoa(String.fromCharCode(...new Uint8Array(pk))), algorithm: 'ML-DSA-87' };
    }
    case 'getCourier': {
      // The courier pays the fee of every vault transaction, so it is already public on
      // chain next to the vault; connected sites may read it (the demo sends to it).
      if (!(await isUnlocked())) throw new DappError(USER_REJECTED, 'unlock STEQ first');
      return { address: (await keysFor(network)).courier.publicKey() };
    }
    case 'signTransaction':
    case 'signAuthEntry':
    case 'signMessage': {
      checkOpts(params.opts, network, vault);
      const field = method === 'signTransaction' ? 'xdr' : method === 'signAuthEntry' ? 'authEntry' : 'message';
      const v = params[field];
      if (typeof v !== 'string' || !v || v.length > 200_000) throw new DappError(INVALID, `missing or invalid ${field}`);
      return askUser(origin, method, { [field]: v }, input);
    }
  }
  throw new DappError(INVALID, `unknown method ${method}`);
}

type Permission = { kind: 'token' | 'nft' | 'nftAll'; contract: string; spender: string; amount?: bigint; unlimited?: boolean; tokenId?: number; until: number; revoke: boolean };

/** A permission as it is kept: amounts as text, and the site that asked for it when STEQ signed it in this browser. */
type KeptPermission = Omit<Permission, 'amount' | 'revoke'> & { amount?: string; origin?: string; at?: number };
interface PermissionCache {
  lastLedger: number;
  list: KeptPermission[];
}
const permissionsKey = (network: NetworkName, vault: string) => `permissions:${network}:${vault}`;
async function readPermissions(network: NetworkName, vault: string): Promise<PermissionCache> {
  const key = permissionsKey(network, vault);
  return ((await chrome.storage.local.get(key))[key] as PermissionCache | undefined) ?? { lastLedger: 0, list: [] };
}
const keepPermission = ({ revoke: _revoke, amount, ...p }: Permission & { at?: number; origin?: string }): KeptPermission => ({ ...p, ...(amount === undefined ? {} : { amount: String(amount) }) });

/** Notes which site a permission was signed for. The ledger says who may spend, never who asked. */
async function rememberPermissions(network: NetworkName, vault: string, origin: string, given: Permission[]) {
  if (!given.length) return;
  const now = await readPermissions(network, vault);
  await chrome.storage.local.set({ [permissionsKey(network, vault)]: { ...now, list: [...now.list, ...given.map((p) => keepPermission({ ...p, origin, at: Date.now() }))].slice(-300) } });
}

/** Everything someone may still take from the vault: what the last week of events shows, plus what was signed here before that. */
async function openPermissionsOf(network: NetworkName, vault: string): Promise<{ list: KeptPermission[]; left: bigint[]; latest: number; complete: boolean }> {
  const { server, scanner, cfg } = await net(network);
  const before = await readPermissions(network, vault);
  type Found = { found: (Permission & { at: number })[]; lastLedger: number };
  const { got, upToDate, latest } = await scanFrom<Found>(scanner, before.lastLedger || Number((await (scanner as AnyServer).getLatestLedger()).sequence) - KEPT_LEDGERS, (range) => approvalEvents(scanner, vault, range), KEPT_LEDGERS);
  const now = await readPermissions(network, vault);
  const merged = [...now.list, ...(got?.found ?? []).map(keepPermission)];
  const list = openPermissions(merged, latest) as KeptPermission[];
  await chrome.storage.local.set({ [permissionsKey(network, vault)]: { lastLedger: Math.max(got?.lastLedger ?? 0, now.lastLedger), list } });
  const left = (await Promise.all(list.map((p) => permissionLeft(server, cfg, vault, p)))) as (bigint | null)[];
  // a contract that does not answer is shown as it was given: better one too many than one too few
  return { list, left: left.map((x, i) => x ?? BigInt(list[i].amount ?? 1)), latest, complete: upToDate };
}
/** One plain sentence per spending permission in the request (revoked ones are not a risk and are left out). */
function permissionWarnings(calls: Decoded[], assets: { code: string; sac: string; decimals: number }[], latest: number): string[] {
  return (findApprovals(calls) as Permission[])
    .filter((p) => !p.revoke)
    .map((p) => {
      const known = assets.find((a) => a.sac === p.contract);
      const symbol = known?.code ?? launchSymbols.get(p.contract);
      const what =
        p.kind === 'nftAll'
          ? `every NFT you hold in ${p.contract}`
          : p.kind === 'nft'
            ? `NFT #${p.tokenId} of ${p.contract}`
            : p.unlimited
              ? `all of your ${symbol ?? `tokens of ${p.contract}`} (no limit)`
              : symbol
                ? `up to ${fmt(p.amount!, known?.decimals ?? 7)} ${symbol}`
                : `up to ${p.amount} units of the token ${p.contract}`;
      return `Spending permission: ${p.spender} will be able to take ${what} from your vault, without asking you again, for ${untilText(p.until, latest)}. Approve only if you trust this site.`;
    });
}

const networkLabel = (n: NetworkName) => (n === 'mainnet' ? 'Mainnet' : 'Testnet');
const otherNetwork = (n: NetworkName): NetworkName => (n === 'mainnet' ? 'testnet' : 'mainnet');
const plainly = (e: unknown, network: NetworkName, token = false) => whyNot(errorText(e), networkLabel(network), networkLabel(otherNetwork(network)), token) as string;

/** What a site's request can take out of the vault, one line per token or NFT. */
function leavingLines(calls: Decoded[], vault: string, assets: { code: string; sac: string; decimals: number }[]): string[] {
  const { tokens, nfts } = leaving(calls, vault) as { tokens: { contract: string; units: bigint }[]; nfts: { contract: string; tokenId: number }[] };
  const all = [
    ...tokens.map(({ contract, units }) => {
      const known = assets.find((a) => a.sac === contract);
      const code = known?.code ?? launchSymbols.get(contract);
      return code ? `${fmt(units, known?.decimals ?? 7)} ${code}` : `${units} units of the token ${contract}`;
    }),
    ...nfts.map((n) => `NFT #${n.tokenId} of ${n.contract}`),
  ];
  return all.length > 8 ? [...all.slice(0, 8), `and ${all.length - 8} more`] : all;
}
const FROM_SITE = 'Text in "quotes" was written by the site. STEQ did not write or check it.';

/** Builds what the approval window shows. Needs the wallet unlocked. */
async function prepareDapp(r: DappRequest): Promise<DappApproval> {
  const meta = await getMeta();
  if (meta.network !== r.network) throw new Error('the network changed since the site asked; ask again from the site');
  if (activeAccount(meta).id !== r.accountId) throw new Error('you switched accounts since the site asked; ask again from the site');
  const network = r.network;
  if (r.method === 'signTransaction') await settleCourier(network, 0); // it pays the fee
  const { courier } = await keysFor(network);
  const vault = await vaultAddress(network);
  const { server, cfg } = await net(network);
  if (r.method === 'signTransaction') await lookForSiteTx(network, courier.publicKey());
  const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
  const base = { id: r.id, origin: r.origin, method: r.method, network, vault, account: activeAccount(meta).name, calls: [] as string[], warnings: [] as string[] };
  const decorate = (calls: Decoded[]) =>
    prettyCalls(
      calls,
      assets,
      vault,
      w.SOROSWAP_ROUTER[network],
      courier.publicKey(),
      (w.AQUARIUS_ROUTER as Record<string, string>)[network],
    );
  if (r.method === 'connect') {
    const exists = await w.vaultExists(server, cfg, vault);
    if (!exists) base.warnings.push('Your vault is not deployed on this network yet. Create it in STEQ first, or the site will not be able to use it.');
    return base;
  }
  if (r.method === 'signMessage') {
    const message = String(r.params.message);
    r.prepared = { message };
    return { ...base, message: showMessage(message) as string };
  }
  if (r.method === 'signTransaction') {
    let tx;
    try {
      tx = TransactionBuilder.fromXDR(String(r.params.xdr), cfg.passphrase);
    } catch {
      throw new Error('the site sent a transaction STEQ cannot read');
    }
    const ops = 'operations' in tx ? tx.operations : [];
    if (ops.length !== 1 || ops[0].type !== 'invokeHostFunction') throw new Error('STEQ signs one Soroban contract call per transaction');
    const func = (ops[0] as { func: xdr.HostFunction }).func;
    const target = func.type === 'hostFunctionTypeInvokeContract' ? Address.fromScAddress(func.invokeContract.contractAddress).toString() : null;
    const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func, site: true }).catch((e: unknown) => {
      throw new Error(plainly(e, network, assets.some((a) => a.sac === target)));
    });
    if ((prep.calls as Decoded[]).some((c) => touchesDirectory(c, (cfg as { name: string }).name))) throw new Error('websites cannot use the vault directory');
    const calls = decorate(prep.calls as Decoded[]);
    r.prepared = { hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, summary: calls[0]?.trim(), maxFee: prep.feeStroops as bigint, permissions: findApprovals(prep.calls) as Permission[] };
    const warnings: string[] = [];
    if (hasProse(prep.calls)) warnings.push(FROM_SITE);
    if (!prep.calls.length) warnings.push('This call needs no authorization from your vault. Only the courier pays the network fee.');
    warnings.push('STEQ replaces the transaction source with your courier, which pays the fee. The site gets back a transaction ready to submit.');
    const now = (await (server as { getLatestLedger: () => Promise<{ sequence: number }> }).getLatestLedger()).sequence;
    const permissions = permissionWarnings(prep.calls as Decoded[], assets, now);
    return { ...base, calls, leaves: leavingLines(prep.calls as Decoded[], vault, assets), permission: permissions.length > 0, feeXlm: fmt(prep.feeStroops as bigint), warnings: [...permissions, ...(await withFeeWarning(warnings, prep.feeStroops as bigint, r.network))] };
  }
  // signAuthEntry
  let preimage;
  try {
    preimage = xdr.HashIdPreimage.fromXdr(String(r.params.authEntry), 'base64');
  } catch {
    throw new Error('the site sent an authorization STEQ cannot read');
  }
  const body = preimageBody(preimage);
  if (!body) throw new Error('this is not a Soroban authorization');
  if (!isForNetwork(body, cfg.passphrase)) {
    const other = otherNetwork(network);
    throw new Error(
      isForNetwork(body, (networkConfig(other) as { passphrase: string }).passphrase)
        ? `this request is for ${networkLabel(other)}, but STEQ is on ${networkLabel(network)}. Switch the network in STEQ or on the site, then ask again.`
        : 'this request is not for Stellar Mainnet or Testnet, so STEQ cannot sign it',
    );
  }
  const decoded = decodeInvocation(body.invocation) as Decoded;
  if (w.touchesContract(decoded, vault)) throw new Error('websites cannot call your vault contract itself (key rotation or upgrade)');
  if (touchesDirectory(decoded, (cfg as { name: string }).name)) throw new Error('websites cannot use the vault directory');
  const latest = (await (server as { getLatestLedger: () => Promise<{ sequence: number }> }).getLatestLedger()).sequence;
  const until = Number(body.signatureExpirationLedger);
  const warnings = [...(hasProse([decoded]) ? [FROM_SITE] : []), 'The site will submit this authorization in its own transaction and pay the fee.'];
  if (until - latest > 17_280) warnings.unshift(`This authorization stays valid for about ${Math.round(((until - latest) * 5) / 3600)} hours, longer than a day. Sign only if you expect that.`);
  if (until <= latest) throw new Error('this authorization has already expired');
  r.prepared = { preimageXdr: String(r.params.authEntry), permissions: findApprovals([decoded]) as Permission[] };
  const permissions = permissionWarnings([decoded], assets, latest);
  return { ...base, calls: decorate([decoded]), leaves: leavingLines([decoded], vault, assets), permission: permissions.length > 0, validForMin: Math.round(((until - latest) * 5) / 60), warnings: [...permissions, ...warnings] };
}

/** Runs the approved request and returns what the site receives. */
async function executeDapp(r: DappRequest, decision: unknown = {}): Promise<unknown> {
  const meta = await getMeta();
  if (meta.network !== r.network) throw new Error('the network changed, ask again from the site');
  if (activeAccount(meta).id !== r.accountId) throw new Error('you switched accounts since the site asked, so nothing was signed; ask again from the site');
  const { courier, vk } = await keysFor(r.network);
  const vault = await vaultAddress(r.network);
  const { server, cfg } = await net(r.network);
  const b64 = (u: Uint8Array) => {
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  };
  switch (r.method) {
    case 'connect': {
      const sites = await getSites();
      sites[r.origin] = { connectedAt: Date.now() };
      await setSites(sites);
      return { address: vault };
    }
    case 'signMessage':
      return { signedMessage: b64(signVaultMessage(r.prepared!.message!, vk.secretKey) as Uint8Array), signerAddress: vault };
    case 'signTransaction': {
      await lookForSiteTx(r.network, courier.publicKey()); // the one before may have arrived while this window was open
      const signedTxXdr = (await w.signVaultTxXdr(server, cfg, { courier, vault, mlDsaSecret: vk.secretKey, hostFnXdr: r.prepared!.hostFnXdr, authXdr: r.prepared!.authXdr, maxFee: approvedFee(r.prepared!.maxFee, decision, r.network) })) as string;
      // The site submits it, so the wallet never sees the result: record what was signed and
      // its hash, which the explorer link resolves once the site has sent it.
      const signedTx = TransactionBuilder.fromXDR(signedTxXdr, cfg.passphrase);
      const siteTx = { hash: bytesToHex(signedTx.hash()), at: Date.now() };
      await chrome.storage.session.set({ [siteTxKey(r.network, courier.publicKey())]: siteTx });
      const host = (() => {
        try {
          return new URL(r.origin).host;
        } catch {
          return r.origin;
        }
      })();
      await pushHistory(r.network, r.accountId, {
        at: siteTx.at,
        kind: 'dapp',
        hash: siteTx.hash,
        summary: `Signed for ${host}: ${r.prepared!.summary ?? 'a contract call'}`,
        ok: true,
      });
      await rememberPermissions(r.network, vault, r.origin, r.prepared!.permissions ?? []);
      return { signedTxXdr, signerAddress: vault };
    }
    case 'signAuthEntry': {
      const preimage = xdr.HashIdPreimage.fromXdr(r.prepared!.preimageXdr!, 'base64');
      const sig = signVaultPreimage(preimage, vk.secretKey, cfg.passphrase, vault) as Uint8Array;
      await rememberPermissions(r.network, vault, r.origin, r.prepared!.permissions ?? []);
      return { signedAuthEntry: b64(sig), signerAddress: vault };
    }
  }
}

// ---------- handlers ----------

const fmt = (units: bigint, d = 7) => w.formatUnits(units, d) as string;

interface Decoded {
  contract: string | null;
  fn: string;
  args: unknown[];
  subs: Decoded[];
}

async function handle(req: Request): Promise<unknown> {
  const me = activeAccount(await getMeta()).id; // who asks: another account may be open by the time it is done
  switch (req.type) {
    case 'state': {
      const meta = await getMeta();
      const unlocked = await isUnlocked();
      let courier: string | null = null;
      if (unlocked) courier = (await keysFor(meta.network)).courier.publicKey();
      const state: WalletState = {
        hasWallet: await hasWallet(),
        unlocked,
        network: meta.network,
        vault: meta.vault[meta.network],
        courier,
        courierIndex: meta.courierIndex[meta.network],
        autoLockMin: meta.autoLockMin,
        explorer: networkConfig(meta.network).explorer,
        lockedUntil: meta.failed.until > Date.now() ? meta.failed.until : null,
        accountId: activeAccount(meta).id,
        accountName: activeAccount(meta).name,
        vaultSeen: unlocked && (await vaultSeen(meta.network, meta.vault[meta.network])),
      };
      return state;
    }

    case 'rotationStart': {
      const { keystore } = await chrome.storage.local.get('keystore');
      await checkPassword(keystore, req.password); // no new words without it
      const meta = await getMeta();
      const network = meta.network;
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      if (!(await w.vaultExists(server, cfg, vault))) throw new Error('create your vault on this network first');
      pruneRotations();
      const id = crypto.randomUUID();
      const phrase = generateMnemonic() as string;
      rotations.set(id, { phrase, network, accountId: meta.activeAccount, createdAt: Date.now() });
      courierSearch = searchCouriers(network).catch(() => undefined);
      return { id, phrase };
    }

    case 'rotationPreview': {
      const r = rotations.get(req.id);
      if (!r || Date.now() - r.createdAt > ROTATION_TTL_MS) throw new Error(ROTATION_GONE);
      const meta = await getMeta();
      if (meta.network !== r.network || meta.activeAccount !== r.accountId) throw new Error('the network or account changed, start again');
      if (await settleCourier(r.network, 0)) return handle(req); // rotated in another browser: everything up to that one is emptied
      const { courier, vk } = await keysFor(r.network);
      await nothingWaiting(r.network, courier.publicKey());
      const vault = await vaultAddress(r.network);
      const { server, cfg } = await net(r.network);
      const s2 = seedFromMnemonic(r.phrase) as Uint8Array;
      const nk = vaultKeys(s2, 0) as { publicKey: Uint8Array };
      const newCourier = courierKeypair(s2, 0).publicKey() as string;
      const prep = await w.prepareVaultRotate(server, cfg, { courierPub: courier.publicKey(), vault, newPublicKey: nk.publicKey });
      const warnings: string[] = (w.DIRECTORY as Record<string, string | null>)[r.network]
        ? ['At the end, the vault is also registered in the vault directory with the new key (signed with the new key, fee paid by the old courier). This only records which vault the new key controls, so restoring with the new words alone finds it.']
        : [
            `Write down the vault address (${vault.slice(0, 6)}…${vault.slice(-6)}, shown in full when you finish) with your new words. A vault keeps the address it was created with, so the new words alone do not lead to it. To restore later, enter the new words, then add this address under "Already have a vault?".`,
          ];
      const courierAssets = [
        ...((await w.balances(server, cfg, courier.publicKey()).catch(() => [])) as { code: string; units: bigint; decimals: number }[]).filter((a) => a.code !== 'XLM' && BigInt(a.units ?? 0) > 0n),
        ...(await launchTokensOn(r.network, server, cfg, courier.publicKey()).catch(() => [])).map((t) => ({ code: t.symbol, units: t.units, decimals: 7 })),
      ];
      let subEntries = 0;
      try {
        subEntries = Number(((await (server as { getAccountEntry: (a: string) => Promise<{ numSubEntries: number }> }).getAccountEntry(courier.publicKey())).numSubEntries) ?? 0);
      } catch {
        /* unknown: the done screen reports anything left behind */
      }
      if (!courierAssets.length && subEntries > 0) {
        warnings.push(
          `Your courier has ${subEntries} trustline${subEntries === 1 ? '' : 's'} or other entries. STEQ removes the empty trustlines of the assets it lists and then closes the old courier, so every XLM moves. A trustline for any other asset (for example from an imported wallet) keeps its reserve, about 0.5 XLM each plus 1 XLM, on the old courier, which the old words still control; the last screen will say what is left.`,
        );
      } else if (courierAssets.length) {
        warnings.push(
          `Your courier also holds ${courierAssets.map((a) => `${fmt(BigInt(a.units), a.decimals)} ${a.code}`).join(', ')}. STEQ moves these into your vault right after the key change, paid by the old courier.${subEntries > 0 ? " A trustline for an asset STEQ does not list keeps its reserve (0.5 XLM) and the account's own 1 XLM on the old courier; the last screen lists anything left there." : ''}`,
        );
      } else {
        warnings.push('The old courier is closed at the end: all of its XLM, the account reserve included, moves to the new courier. If an exchange has its address saved, give it the new one.');
      }
      const acct = activeAccount(meta);
      const inUse = meta.courierIndex[r.network];
      const earlier = (await couriersOnLedger(r.network).catch(() => [])).filter((c) => c.index < inUse);
      if (earlier.length) {
        warnings.push(
          `STEQ also empties and closes ${earlier.length === 1 ? 'the earlier courier' : `the ${earlier.length} earlier couriers`} of your current words: ${earlier.map((c) => `${short(c.address)} with ${fmt(c.balance)} XLM`).join(', ')}. The XLM goes to your new courier, tokens and NFTs go into the vault.`,
        );
      }
      const { keep, money, unsure } = await stillOnWords(acct.seedId, { accountId: acct.id, index: acct.index, network: r.network, vault, courier: inUse, known: meta.vault });
      if (money.length) warnings.unshift(`Your current words also hold ${money.join(', ')}, and that stays with them. Move it out yourself before you throw the old paper away.`);
      if (keep.length) {
        warnings.unshift(
          `This changes one vault. Your current words still control ${keep.join(', ')}, so do not throw them away. If someone may have seen them, change ${keep.length === 1 ? 'that key' : 'those keys'} next, or move everything out.`,
        );
      }
      if (unsure.length) warnings.push(`STEQ could not check ${unsure.join(' and ')} for other vaults of your current words. Keep them until you have looked there yourself.`);
      const unlisted = await unlistedOn(r.network, server, cfg, courier.publicKey()).catch(() => []);
      if (unlisted.length) {
        warnings.push(
          `Your courier also holds ${unlisted.map((a) => `${a.amount} ${a.code}`).join(', ')}, which STEQ does not list and cannot move. It stays on the old courier, which only the old words control: move it out with another Stellar wallet before you throw the old words away.`,
        );
      }
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      return {
        network: r.network,
        vault,
        oldCourier: courier.publicKey(),
        newCourier,
        oldKey: bytesToHex(vk.publicKey.slice(0, 8)),
        newKey: bytesToHex(nk.publicKey.slice(0, 8)),
        calls: prettyCalls(prep.calls as Decoded[], assets, vault, null, courier.publicKey()),
        feeXlm: fmt(prep.feeStroops as bigint),
        warnings: await withFeeWarning(warnings, prep.feeStroops as bigint, r.network),
      };
    }

    case 'rotationConfirm': {
      const r = rotations.get(req.id);
      if (!r || Date.now() - r.createdAt > ROTATION_TTL_MS) throw new Error(ROTATION_GONE);
      const meta = await getMeta();
      if (meta.network !== r.network || meta.activeAccount !== r.accountId) throw new Error('the network or account changed, start again');
      if (meta.rotating || changingKey) throw new Error('another key change is not finished yet: STEQ is looking at the ledger, wait a minute');
      const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
      await checkPassword(keystore, req.password); // wrong password throws here, before anything is sent
      const { acct, courier, vk } = await keysFor(r.network);
      await nothingWaiting(r.network, courier.publicKey());
      const vault = await vaultAddress(r.network);
      const { server, cfg } = await net(r.network);
      const s2 = seedFromMnemonic(r.phrase) as Uint8Array;
      const newPublicKey = (vaultKeys(s2, 0) as { publicKey: Uint8Array }).publicKey;
      s2.fill(0);
      const prep = await w.prepareVaultRotate(server, cfg, { courierPub: courier.publicKey(), vault, newPublicKey });
      // The new words are kept first, sealed with the wallet password: from the moment the change leaves they may be
      // the only ones that open the vault, whatever happens to this browser.
      const seedId = `s${Date.now().toString(36)}`;
      await chrome.storage.local.set({ extraKeystores: { ...((extraKeystores ?? {}) as Record<string, unknown>), [seedId]: await seal(r.phrase, req.password) } });
      await storePhrase(seedId, r.phrase);
      const rotating: Rotating = { network: r.network, accountId: acct.id, vault, seedId, newKey: bytesToHex(newPublicKey), oldSeedId: acct.seedId, oldIndex: acct.index, oldCourierIndex: meta.courierIndex[r.network], known: meta.vault };
      changingKey = true;
      try {
        await setMeta({ rotating, rotated: null, newWordsShown: null });
        const onSend = ({ hash, last }: { hash: string; last: number }) => changeMeta((now) => (now.rotating ? { rotating: { ...now.rotating, hash, last } } : null));
        try {
          await w.sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: vk.secretKey, hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, maxFee: approvedFee(undefined, req, r.network), onSend });
        } catch (e) {
          if (e instanceof UndecidedError) throw new Error('the network does not answer, so it is not known yet whether the key was changed. Keep both papers. Your new words are saved, and STEQ finishes this by itself as soon as the network answers');
          await dropRotation(rotating); // the vault still answers to the old words
          throw e;
        }
        rotations.delete(req.id);
        return await finishRotation((await getMeta()).rotating!);
      } finally {
        changingKey = false;
      }
    }

    case 'rotationSeen':
      await setMeta({ rotated: null, newWordsShown: null });
      return true;

    case 'rotationShown':
      if (rotations.has(req.id)) await setMeta({ newWordsShown: req.id });
      return true;

    case 'rotationDrop':
      rotations.delete(req.id);
      await changeMeta((now) => (now.newWordsShown === req.id ? { newWordsShown: null } : null));
      return true;

    case 'adoptVault': {
      const address = req.address.trim();
      if (!StrKey.isValidContract(address)) throw new Error('enter the vault address (C...)');
      const { network } = await getMeta();
      const { acct, vk } = await keysFor(network);
      const { server, cfg } = await net(network);
      const onChain = (await w.vaultPublicKey(server, cfg, address).catch(() => null)) as Uint8Array | null;
      if (!onChain) throw new Error('no STEQ vault at this address on this network');
      if (bytesToHex(onChain) !== bytesToHex(vk.publicKey)) throw new Error('this vault is controlled by a different key, not by these words');
      await setVault(network, acct, address);
      // record it in the vault directory, so next time these words alone find it
      try {
        const func = w.directoryRegisterCall(cfg, address);
        const { courier } = await keysFor(network);
        if (func && (await w.accountXlm(server, cfg, courier.publicKey()))) {
          const reg = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault: address, func });
          if (!matchesExpectedCalls(reg.calls, [{ contract: (w.DIRECTORY as Record<string, string>)[network], fn: 'register', args: [address] }])) throw new Error('unexpected directory authorization');
          const r2 = await w.sendPreparedVaultTx(server, cfg, { courier, vault: address, mlDsaSecret: vk.secretKey, hostFnXdr: reg.hostFnXdr, authXdr: reg.authXdr });
          await pushHistory(network, me, { at: Date.now(), kind: 'send', hash: r2.hash, summary: 'Vault recorded in the vault directory', ok: true });
        }
      } catch {
        /* adding the vault worked; recording it can be done later */
      }
      return address;
    }

    case 'newMnemonic':
      return generateMnemonic();

    case 'importWallet': {
      if (await hasWallet()) throw new Error('a wallet already exists in this browser');
      const phrase = normalizeMnemonic(req.mnemonic);
      if (!isValidMnemonic(phrase)) throw new Error('this is not a valid 12- or 24-word seed phrase');
      if (req.password.length < MIN_PASSWORD_LENGTH) throw new Error(`use at least ${MIN_PASSWORD_LENGTH} characters`);
      const keystore = await seal(phrase, req.password);
      // restored words that are already in use on mainnet open there: on testnet the wallet would look empty
      const network = req.restored && (await usedOnMainnet(phrase)) ? 'mainnet' : DEFAULT_META.network;
      await chrome.storage.local.set({ keystore });
      await setMeta({ ...DEFAULT_META, network });
      await startSession(PRIMARY, phrase);
      await touch();
      return true;
    }

    case 'unlock': {
      const meta = await getMeta();
      if (meta.failed.until > Date.now()) {
        throw new Error(`too many attempts, try again in ${Math.ceil((meta.failed.until - Date.now()) / 1000)} s`);
      }
      const { keystore } = await chrome.storage.local.get('keystore');
      if (!keystore) throw new Error('no wallet in this browser');
      try {
        const primary = (await open(keystore, req.password)) as string;
        await setMeta({ failed: { count: 0, until: 0 } });
        // Only the seed of the account in use is opened; other seeds stay sealed.
        const { extraKeystores } = await chrome.storage.local.get('extraKeystores');
        const boxes: Record<string, unknown> = { ...((extraKeystores ?? {}) as Record<string, unknown>), [PRIMARY]: keystore };
        let acct = activeAccount(meta);
        if (!boxes[acct.seedId]) {
          // the words of this account are not in this browser any more: never open it with other ones
          acct = meta.accounts.find((a) => boxes[a.seedId]) ?? acct;
          await changeMeta((now) => opened(now, acct.id));
        }
        const phraseOf = async (id: string) => (id === PRIMARY ? primary : ((await open(boxes[id], req.password)) as string));
        await startSession(acct.seedId, await phraseOf(acct.seedId));
        // a key change that was interrupted needs both of its seeds to be finished
        for (const id of meta.rotating ? [meta.rotating.seedId, meta.rotating.oldSeedId] : []) if (id !== acct.seedId && boxes[id]) await storePhrase(id, await phraseOf(id));
        await touch();
        return true;
      } catch (e) {
        const count = meta.failed.count + 1;
        const until = count >= 5 ? Date.now() + 30_000 * 2 ** Math.min(count - 5, 6) : 0;
        await setMeta({ failed: { count, until } });
        throw e;
      }
    }

    case 'lock':
      await lock();
      return true;

    case 'setNetwork':
      pending.clear();
      await setMeta({ network: req.network });
      return true;

    case 'overview': {
      const { network, rotating } = await getMeta();
      // most of the time that is one look; finishing a key change takes longer, and the page says so meanwhile
      if (rotating) await Promise.race([settleRotation(), new Promise((r) => setTimeout(r, 4_000))]);
      await settleCourier(network);
      const slow = (await settleSending(network)).filter((x) => Date.now() - x.at > SLOW_MS);
      const meta = await getMeta();
      const { courier, vk } = await keysFor(network);
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const live = vaultLive(network, server, cfg, vault);
      const [deployed, ours, vaultBalances, courierBalances, prices, times] = await Promise.all([
        live,
        live.then((yes) => !yes || vaultIsOurs(network, server, cfg, vault)),
        w.balances(server, cfg, vault),
        w.balances(server, cfg, courier.publicKey()),
        oracleUsd(network, server, cfg),
        testnetTimes(network),
      ]);
      // an account with XLM exists; only an empty answer needs the second look that tells "none yet" from "zero"
      const heldXlm = (courierBalances as { code: string; units: bigint }[]).find((b) => b.code === 'XLM')?.units ?? 0n;
      const courierUnits = heldXlm > 0n ? heldXlm : ((await w.accountXlm(server, cfg, courier.publicKey())) as bigint | null);
      // Tokens the Reflector oracle does not carry get a market price (marked so the UI can
      // say where it came from): classic assets from the last day's Horizon trades, Soroban-only
      // tokens from a small swap quote into USDC. Only held tokens are listed, so only they are priced.
      const marketPriced = new Set<string>();
      if (network === 'mainnet') {
        const oracle = prices as Record<string, { usd: number }>;
        type Known = { code: string; decimals: number; sac: string; asset?: { issuer?: string } };
        const known = w.knownAssets(cfg) as Known[];
        const usdcIssuer = known.find((k) => k.code === 'USDC')?.asset?.issuer;
        const usdcSac = known.find((k) => k.code === 'USDC')!.sac;
        const xlmUsd = oracle.XLM?.usd ?? null;
        const held = new Set(
          [...(vaultBalances as { code: string; units: bigint }[]), ...(courierBalances as { code: string; units: bigint }[])].filter((b) => b.units > 0n).map((b) => b.code),
        );
        const missing = known.filter((k) => held.has(k.code) && !oracle[k.code] && k.code !== 'XLM');
        for (let i = 0; i < missing.length; i += 4) {
          const batch = missing.slice(i, i + 4);
          const got = await Promise.all(
            batch.map((k) =>
              k.asset?.issuer ? spotUsd('mainnet', { code: k.code, issuer: k.asset.issuer }, { code: 'USDC', issuer: usdcIssuer }, xlmUsd) : quoteUsd(server, cfg, k, usdcSac),
            ),
          );
          batch.forEach((k, j) => {
            if (got[j] !== null) {
              oracle[k.code] = { usd: got[j]! };
              marketPriced.add(k.code);
            }
          });
        }
      }
      const assets = (vaultBalances as { code: string; name: string; decimals: number; units: bigint; sac: string }[]).map((b) => {
        const price = (prices as Record<string, { usd: number }>)[b.code]?.usd ?? null;
        const amount = fmt(b.units, b.decimals);
        const known = (w.knownAssets(cfg) as { code: string; asset?: { issuer?: string } }[]).find((k) => k.code === b.code);
        return { code: b.code, name: b.name, decimals: b.decimals, amount, price, priceSource: price === null ? undefined : marketPriced.has(b.code) ? ('market' as const) : ('oracle' as const), usd: price === null ? null : Number(amount) * price, sac: b.sac, issuer: known?.asset?.issuer };
      });
      const priced = assets.filter((a) => a.usd !== null);
      const cb = courierBalances as { code: string; units: bigint; decimals: number }[];
      const totals = (vaultBalances as { code: string; decimals: number; units: bigint }[]).map((b) => {
        const units = b.units + (cb.find((c) => c.code === b.code)?.units ?? 0n);
        const amount = fmt(units, b.decimals);
        const price = (prices as Record<string, { usd: number }>)[b.code]?.usd ?? null;
        return { code: b.code, amount, usd: price === null ? null : Number(amount) * price };
      });
      const keepUnits = BigInt(Math.round(w.COURIER_KEEP_XLM * 1e7));
      const courierCourierUnits = courierUnits === null ? 0n : (courierUnits as bigint);
      const minUnits = BigInt(COURIER_MIN_XLM * 1e7);
      // on an overfull testnet, what the vault costs there right now
      const crowdedVaultXlm = times > CROWDED && !deployed ? await (w.vaultFee(server, cfg, FACTORY[network], vk.publicKey) as Promise<bigint>).then((f) => Number(f / 10_000_000n), () => null) : null;
      const overview: Overview = {
        vault,
        deployed: Boolean(deployed),
        keyChanged: Boolean(deployed) && !ours,
        courier: courier.publicKey(),
        courierXlm: courierUnits === null ? null : fmt(courierUnits as bigint),
        courierFunded: courierCourierUnits >= (deployed ? keepUnits / 2n : minUnits),
        courierNeedsXlm: fmt(courierCourierUnits >= minUnits ? 0n : minUnits - courierCourierUnits),
        assets,
        courierAssets: (courierBalances as { code: string; units: bigint; decimals: number }[])
          .filter((b) => b.units > 0n)
          .map((b) => ({ code: b.code, amount: fmt(b.units, b.decimals) })),
        courierLines: (courierBalances as { code: string; line?: boolean }[]).filter((b) => b.line).map((b) => b.code),
        totalUsd: priced.length ? priced.reduce((s, a) => s + (a.usd ?? 0), 0) : null,
        totals,
        totalUsdAll: totals.some((x) => x.usd !== null) ? totals.reduce((s, x) => s + (x.usd ?? 0), 0) : null,
        pricesFrom: priced.length ? 'Reflector oracle' : null,
        courierKeeps: Math.ceil(w.COURIER_KEEP_XLM * times),
        crowdedVaultXlm,
        onItsWay: slow.map((x) => x.summary),
        changingKey: Boolean(meta.rotating),
        rotated: meta.rotated ?? (meta.newWordsShown && !rotations.has(meta.newWordsShown) ? { done: null, unfinished: true } : null),
      };
      // a courier without XLM may have been rotated in another browser
      if (!overview.courierFunded && (await settleCourier(network, 30_000))) return handle(req);
      return overview;
    }

    case 'fundTestnet': {
      const meta = await getMeta();
      if (meta.network !== 'testnet') throw new Error('friendbot only exists on testnet');
      const { courier } = await keysFor('testnet');
      await friendbot(networkConfig('testnet'), courier.publicKey());
      return true;
    }

    case 'createVault': {
      const meta = await getMeta();
      const network = meta.network;
      const factory = FACTORY[network];
      if (!factory) throw new Error(`STEQ is not deployed on ${network} yet`);
      const { acct, courier, vk } = await keysFor(network);
      const { server, cfg } = await net(network);
      const vault = await vaultAddress(network);
      if (await w.vaultExists(server, cfg, vault)) return vault;
      await sendNoted({ network, accountId: me, courier: courier.publicKey(), kind: 'deploy', summary: 'Vault created' }, (onSend) => w.deployVault(server, cfg, courier, factory, vk.publicKey, { maxFee: approvedFee(undefined, req, network), onSend }));
      await setVault(network, acct, vault);
      return vault;
    }

    case 'prepareSend': {
      const meta = await getMeta();
      const network = meta.network;
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const vault = await vaultAddress(network);
      const to = req.to.trim();
      const recipient = readRecipient(to) as { kind: 'account' | 'muxed' | 'contract'; base: string } | null;
      if (!recipient) throw new Error('not a valid Stellar address');
      const { kind, base } = recipient;
      if (base === vault) throw new Error('that is your own vault');
      const toCourier = base === courier.publicKey();
      const stranger = req.token ? await otherToken(meta, network, vault, req.token) : null;
      if (req.token && !stranger) throw new Error('unknown token');
      const listed = w.knownAssets(cfg) as { code: string; sac: string; decimals: number; asset?: unknown }[];
      const asset = stranger ? { code: stranger.code, sac: stranger.contract, decimals: stranger.decimals, asset: undefined } : listed.find((a) => a.code === req.code);
      if (!asset) throw new Error('unknown asset');
      const units = w.parseUnits(req.amount, asset.decimals) as bigint;
      const amount = fmt(units, asset.decimals);

      // A memo, or an M... address, needs an ordinary payment: the vault pays the courier and the courier pays it on.
      const memo = readMemo(req.memo, req.memoType) as Memo | null;
      if (memo && kind === 'contract') throw new Error('a contract address (C...) takes no memo: leave it empty');
      if (memo && kind === 'muxed') throw new Error('an M... address already carries the number a memo would: leave the memo empty');
      if (toCourier && (memo || kind === 'muxed')) throw new Error('that is your own courier: it needs no memo');
      const onward: Onward | null = !toCourier && (memo || kind === 'muxed' || (req.plain && kind === 'account')) ? { to, memo, code: asset.code, amount } : null;
      if (onward && !asset.asset) throw new Error(`${asset.code} can only be sent to an address that needs no memo`);

      const warnings: string[] = [];
      if (kind === 'contract') {
        const warning = (await checkContract(server, network, base, knownContracts(network, cfg))) as string | null;
        if (warning) warnings.push(warning);
      } else if (stranger) {
        const cannot = (await w.canReceive(server, cfg, asset.sac, base)) as string | null;
        if (cannot) throw new Error(cannot);
      } else {
        const notes = (await w.checkRecipient(server, cfg, asset.code, base)) as string[];
        if (notes.length && onward) throw new Error(`there is no account at this address on ${network}. Check the address and the network`);
        if (notes.length && units < 10_000_000n) throw new Error('this account does not exist yet: the first payment to it must be at least 1 XLM'); // the network refuses less
        warnings.push(...notes);
      }
      if (stranger && kind !== 'contract' && !toCourier) await notToAnExchange(network, server, cfg, base, 'tokens they do not trade');
      else if (kind === 'account' && !toCourier && !memo) {
        const warning = await askForMemo(network, server, cfg, base, Boolean(req.plain));
        if (warning) warnings.push(warning);
      }
      if (onward) {
        if (await readWaiting(network, courier.publicKey())) throw new Error('another payment is still waiting on your courier: finish it or take it back on the home screen first');
        if (asset.code !== 'XLM') {
          try {
            await (server as AnyServer).getTrustline(courier.publicKey(), asset.asset);
          } catch (e) {
            if (!isMissing(e)) throw e;
            throw new HintError(`your courier passes this payment on, and it cannot hold ${asset.code} yet`, { line: asset.code });
          }
        }
      }

      const prep = await w.prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault, sac: asset.sac, to: onward ? courier.publicKey() : to, units });
      if (stranger && !matchesExpectedCalls(prep.calls, [{ contract: asset.sac, fn: 'transfer', args: [vault, to, units] }])) {
        throw new Error('this token asked your vault to authorize more than the transfer itself (for example a payment). It may be a scam token that someone sent you; STEQ refused to sign it.');
      }
      let maxFee = prep.feeStroops as bigint;
      if (onward) {
        maxFee += PAYMENT_FEE_STROOPS as bigint;
        const short = maxFee - ((await w.spendableXlm(server, courier.publicKey())) as bigint);
        if (short > 0n && network !== 'testnet') throw new Error(`your courier needs about ${fmt(short)} XLM more to pay the fees of this payment`); // on testnet friendbot pays
      }
      const id = crypto.randomUUID();
      pending.set(id, {
        kind: 'send',
        summary: onward ? `Moved ${amount} ${asset.code} from vault to courier, to pay ${to}` : toCourier ? `Moved ${amount} ${asset.code} from vault to courier` : `Sent ${amount} ${asset.code} to ${to}`,
        ttlMs: SEND_TTL_MS,
        network,
        vault,
        to,
        code: asset.code,
        amount,
        hostFnXdr: prep.hostFnXdr,
        authXdr: prep.authXdr,
        maxFee: prep.feeStroops as bigint,
        createdAt: Date.now(),
        ...(onward ? { onward } : {}),
      });
      const calls = prettyCalls(prep.calls as Decoded[], stranger ? [...listed, asset] : listed, vault, null, courier.publicKey());
      const contact = meta.contacts.find((c) => c.address === to);
      const firstTime = !toCourier && !contact && !meta.sentTo[network].includes(to);
      const never = 'You have never sent to this address. Check the first and last characters.';
      if (firstTime && kind === 'contract') warnings.push(never); // what the contract is comes first
      else if (firstTime) warnings.unshift(never);
      if (stranger) warnings.push(`STEQ does not list ${asset.code}. Its name says nothing about what it is: check the token contract ${short(asset.sac)}.`);
      {
        const cache = await readIncoming(network, vault);
        const twin = knownAddresses(meta, network, cache, [vault, courier.publicKey()]).find((k) => lookalike(k, to));
        if (twin) {
          const twinContact = meta.contacts.find((c) => c.address === twin);
          const what = twinContact ? `your contact "${twinContact.name}" (${short(twin)})` : `${short(twin)}, an address you used before,`;
          warnings.unshift(
            `Danger: this address starts and ends like ${what} but it is a different address. This is how address-poisoning scams work. Copy the address from its real source, not from your history.`,
          );
        }
      }
      const preview: SendPreview = {
        id,
        code: asset.code,
        amount,
        to,
        calls,
        feeXlm: fmt(maxFee),
        warnings: await withFeeWarning(warnings, maxFee, network),
        firstTime,
        contactName: contact?.name,
        ...(onward ? { onward: { memo: memo?.value ?? null, memoType: memo?.type ?? null } } : {}),
      };
      return preview;
    }

    case 'confirmSend': {
      const p = await confirmed(req.id, 'send');
      if (!p.onward) return (await sendConfirmed(me, req, p, { to: p.to })).hash;
      const { courier } = await keysFor(p.network);
      const { server, cfg } = await net(p.network);
      if (await readWaiting(p.network, courier.publicKey())) throw new Error('another payment is still waiting on your courier: finish it or take it back on the home screen first');
      const decimals = (w.knownAssets(cfg) as { code: string; decimals: number }[]).find((a) => a.code === p.onward!.code)!.decimals;
      const onward = { ...p.onward, units: String(w.parseUnits(p.onward.amount, decimals)), at: Date.now() };
      await sendConfirmed(me, req, p, { kind: 'courier', onward }); // from here on the money is on the courier, and noted as waiting there
      return payOn(p.network, me, server, cfg, courier, (await readWaiting(p.network, courier.publicKey()))!);
    }

    case 'waitingPayment': {
      const { network } = await getMeta();
      const { courier } = await keysFor(network);
      await settleSending(network); // the money may have reached the courier while nobody was looking
      const waiting = await readWaiting(network, courier.publicKey());
      if (!waiting) return null;
      if (waiting.sent) {
        // it may have gone through after all, for example when this page was closed too early
        const { server } = await net(network);
        const r = (await (server as AnyServer).getTransaction(waiting.sent.hash).catch(() => null)) as { status?: string } | null;
        if (r?.status === 'SUCCESS') {
          await paidOn(network, me, courier.publicKey(), waiting, waiting.sent.hash);
          return null;
        }
      }
      const out: WaitingPayment = { to: waiting.to, memo: waiting.memo?.value ?? null, code: waiting.code, amount: waiting.amount };
      return out;
    }

    case 'finishPayment': {
      const { network } = await getMeta();
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      await settleSending(network); // the money may have reached the courier while nobody was looking
      const waiting = await readWaiting(network, courier.publicKey());
      if (!waiting) throw new Error('no payment is waiting');
      return payOn(network, me, server, cfg, courier, waiting);
    }

    case 'takeBackPayment': {
      const { network } = await getMeta();
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      await settleSending(network); // the money may have reached the courier while nobody was looking
      const waiting = await readWaiting(network, courier.publicKey());
      if (!waiting) throw new Error('no payment is waiting');
      const paid = await lastTry(network, server, waiting); // it has to be over first, or the same money could leave twice
      if (paid) {
        await paidOn(network, me, courier.publicKey(), waiting, paid);
        throw new Error('the payment went through after all, so there is nothing to take back');
      }
      const vault = await vaultAddress(network);
      await vaultReady(network, server, cfg, vault);
      const limits = (await w.depositLimits(server, cfg, courier.publicKey())) as { code: string; max: bigint; decimals: number }[];
      const limit = limits.find((l) => l.code === waiting.code)!;
      const units = BigInt(waiting.units) < limit.max ? BigInt(waiting.units) : limit.max; // the courier keeps what it needs for fees
      if (units > 0n) {
        const { hash } = (await w.depositToVault(server, cfg, courier, vault, waiting.code, units)) as { hash: string };
        await pushHistory(network, me, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${fmt(units, limit.decimals)} ${waiting.code} from courier to vault`, ok: true });
      }
      await clearWaiting(network, courier.publicKey());
      return { amount: fmt(units, limit.decimals), code: waiting.code };
    }

    case 'sweep': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const vault = await vaultAddress(meta.network);
      await vaultReady(meta.network, server, cfg, vault);
      await nothingWaiting(meta.network, courier.publicKey());
      // launchpad tokens first, while the courier still has all of its XLM for the fees
      const launch: { code: string; units: bigint; decimals: number; hash: string }[] = [];
      for (const t of await launchTokensOn(meta.network, server, cfg, courier.publicKey())) {
        const { hash } = (await w.courierTokenTransfer(server, cfg, courier, t.token, vault, t.units)) as { hash: string };
        launch.push({ code: t.symbol, units: t.units, decimals: 7, hash });
      }
      const moved = [...launch, ...((await w.sweepCourier(server, cfg, courier, vault, await testnetTimes(meta.network))) as { code: string; units: bigint; decimals: number; hash: string }[])];
      for (const m of moved) {
        await pushHistory(meta.network, me, { at: Date.now(), kind: 'sweep', hash: m.hash, summary: `Moved ${fmt(m.units, m.decimals)} ${m.code} from courier to vault`, ok: true });
      }
      return moved.map((m) => ({ code: m.code, amount: fmt(m.units, m.decimals), hash: m.hash }));
    }

    case 'depositLimits': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const limits = (await w.depositLimits(server, cfg, courier.publicKey(), await testnetTimes(meta.network))) as { code: string; decimals: number; held: bigint; max: bigint }[];
      return limits.map((l) => ({ code: l.code, held: fmt(l.held, l.decimals), max: fmt(l.max, l.decimals) }));
    }

    case 'deposit': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const vault = await vaultAddress(meta.network);
      await vaultReady(meta.network, server, cfg, vault);
      await nothingWaiting(meta.network, courier.publicKey());
      const asset = (w.knownAssets(cfg) as { code: string; decimals: number }[]).find((a) => a.code === req.code);
      if (!asset) throw new Error('unknown asset');
      const units = w.parseUnits(req.amount, asset.decimals) as bigint;
      const { hash } = (await w.depositToVault(server, cfg, courier, vault, req.code, units)) as { hash: string };
      await pushHistory(meta.network, me, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${fmt(units, asset.decimals)} ${req.code} from courier to vault`, ok: true });
      return { amount: fmt(units, asset.decimals), hash };
    }

    case 'courierLaunchTokens': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const held = await launchTokensOn(meta.network, server, cfg, courier.publicKey());
      if (!held.length) return [];
      const [logos, usd, vault] = await Promise.all([
        logosOf(meta.network, server, held.map((t) => t.token)).catch(() => ({}) as Record<string, string | null>),
        quoteUsdPrices(meta.network, server, cfg).catch(() => ({})),
        vaultAddress(meta.network),
      ]);
      return held.map((t) => {
        const p = toLaunchPool(t.pool, vault, usd, 0n, meta.network, 0n);
        return { token: t.token, symbol: t.symbol, name: t.name, amount: fmt(t.units), logo: logos[t.token] ?? null, price: p.quoteUsd !== null ? p.priceQuote * p.quoteUsd : null };
      });
    }

    case 'courierUnlisted': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      return unlistedOn(meta.network, server, cfg, courier.publicKey());
    }

    case 'depositLaunch': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const vault = await vaultAddress(meta.network);
      await vaultReady(meta.network, server, cfg, vault);
      const t = (await launchTokensOn(meta.network, server, cfg, courier.publicKey())).find((x) => x.token === req.token);
      if (!t) throw new Error('the courier does not hold this launchpad token');
      const units = w.parseUnits(req.amount, 7) as bigint;
      if (units > t.units) throw new Error(`the courier holds only ${fmt(t.units)} ${t.symbol}`);
      const { hash } = (await w.courierTokenTransfer(server, cfg, courier, t.token, vault, units)) as { hash: string };
      await pushHistory(meta.network, me, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${fmt(units)} ${t.symbol} from courier to vault`, ok: true });
      return { amount: fmt(units), hash };
    }

    case 'addTrustline': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const code = req.code ?? 'USDC';
      if (!(w.knownAssets(cfg) as { code: string; asset?: { issuer?: string } }[]).find((a) => a.code === code)?.asset?.issuer) throw new Error(`the courier cannot hold ${code}`);
      const { hash } = await w.addCourierTrustline(server, cfg, courier, code);
      await pushHistory(meta.network, me, { at: Date.now(), kind: 'trustline', hash, summary: `Courier can now receive ${code}`, ok: true });
      return hash;
    }

    case 'rotateCourier': {
      const meta = await getMeta();
      const network = meta.network;
      const acct = activeAccount(meta);
      const oldIndex = meta.courierIndex[network];
      const oldCourier = await courierAt(oldIndex);
      const newCourier = await courierAt(oldIndex + 1);
      const { server, cfg } = await net(network);
      await nothingWaiting(network, oldCourier.publicKey());
      // Never switch to a courier that cannot pay fees: that would leave the vault with no way to move.
      const newXlm = (await w.accountXlm(server, cfg, newCourier.publicKey())) as bigint | null;
      const spendable = (await w.spendableXlm(server, oldCourier.publicKey())) as bigint;
      if ((newXlm ?? 0n) < 15_000_000n && spendable < 20_000_000n) {
        throw new Error(`the courier has only ${fmt(spendable)} XLM to spare, too little to fund a new one. Send it at least 3 XLM first.`);
      }
      const vault = await vaultAddress(network);
      const deployed = (await w.vaultExists(server, cfg, vault)) && (await vaultIsOurs(network, server, cfg, vault));
      let tokens: string[] = [];
      if (deployed) {
        try {
          tokens = await courierTokensToVault(network, me, server, cfg, oldCourier, vault);
        } catch (e) {
          throw new Error(`the courier was not rotated: a token it holds could not be moved to your vault first (${(e as Error).message})`);
        }
      }
      const funded = (newXlm ?? 0n) >= 15_000_000n;
      const nfts = deployed ? await courierNftsToVault(network, me, server, cfg, oldCourier, vault, funded ? 0n : 20_000_000n) : { moved: [], left: [] };
      tokens = [...tokens, ...nfts.moved];
      // the moves above cost fees: look again before switching, so the new courier can always pay
      const rest = (await w.spendableXlm(server, oldCourier.publicKey())) as bigint;
      if (!funded && rest < 15_000_000n) {
        throw new Error(`the courier was not rotated: after moving ${tokens.length ? tokens.join(', ') : 'what it held'} to your vault it has only ${fmt(rest)} XLM to spare, too little to fund a new one. Send it at least 3 XLM and rotate again.`);
      }
      const unlisted = await unlistedOn(network, server, cfg, oldCourier.publicKey()).catch(() => []);
      await dropEmptyLines(network, server, cfg, oldCourier).catch(() => undefined); // so their 0.5 XLM moves too
      const moved = (await w.moveCourierXlm(server, cfg, oldCourier, newCourier.publicKey())) as { hash: string; units: bigint } | null;
      await setCourierNumber(network, acct, oldIndex, oldIndex + 1);
      if (moved) {
        await pushHistory(network, me, { at: Date.now(), kind: 'courier', hash: moved.hash, summary: `Courier rotated, moved ${fmt(moved.units)} XLM`, ok: true });
      }
      return { courier: newCourier.publicKey(), moved: moved ? fmt(moved.units) : '0', tokens, left: [...unlisted.map((a) => `${a.amount} ${a.code}`), ...nfts.left] };
    }

    case 'otherCouriers': {
      // Couriers from the same words, other than the one in use, that hold money: someone paid an
      // address from before a rotation, or the words came from a wallet with several accounts.
      const meta = await getMeta();
      const network = meta.network;
      const current = meta.courierIndex[network];
      const { server, cfg } = await net(network);
      const out: OtherCourier[] = [];
      for (const c of await couriersOnLedger(network)) {
        if (c.index === current) continue;
        const spare = spareXlm(c) as bigint;
        const tokens = c.subEntries ? ((await w.balances(server, cfg, c.address)) as { code: string; units: bigint; decimals: number }[]).filter((b) => b.code !== 'XLM' && b.units > 0n) : [];
        if (spare < COURIER_WORTH_STROOPS && !tokens.length) continue;
        out.push({ index: c.index, address: c.address, xlm: fmt(spare), tokens: tokens.map((t) => ({ code: t.code, amount: fmt(t.units, t.decimals) })), later: c.index > current });
      }
      return out;
    }

    case 'useCourier': {
      // Only ever forward: an earlier courier may have been left because its key leaked.
      const meta = await getMeta();
      const network = meta.network;
      const current = meta.courierIndex[network];
      const to = (await couriersOnLedger(network, current)).find((c) => c.index === req.index && c.index > current);
      if (!to) throw new Error('that courier is not on the ledger');
      await setCourierNumber(network, activeAccount(meta), current, to.index);
      return { courier: to.address };
    }

    case 'collectCourier': {
      // Empties an earlier courier: its tokens go into the vault, its XLM to the courier in use.
      const meta = await getMeta();
      const network = meta.network;
      const current = meta.courierIndex[network];
      if (!Number.isInteger(req.index) || req.index < 0 || req.index >= current) throw new Error('that is not an earlier courier');
      const { server, cfg } = await net(network);
      const from = await courierAt(req.index);
      const to = await courierAt(current);
      const vault = await vaultAddress(network);
      let tokens: string[] = [];
      let failed: string | null = null;
      let lent = 0n;
      if ((await w.vaultExists(server, cfg, vault)) && (await vaultIsOurs(network, server, cfg, vault))) {
        const holds = ((await w.balances(server, cfg, from.publicKey())) as { code: string; units: bigint }[]).some((b) => b.code !== 'XLM' && b.units > 0n);
        if (holds && ((await w.spendableXlm(server, from.publicKey())) as bigint) < 10_000_000n) {
          // it cannot pay for moving its tokens: lend it 1 XLM, which comes back with the rest below
          if (((await w.spendableXlm(server, to.publicKey())) as bigint) < 15_000_000n) throw new Error('your courier needs about 3 XLM first, to pay for moving these tokens');
          lent = 10_000_000n;
          await w.payCourier(server, cfg, to, from.publicKey(), lent);
        }
        try {
          tokens = await courierTokensToVault(network, me, server, cfg, from, vault);
        } catch (e) {
          failed = errorText(e) as string; // the XLM, a loan included, still comes back
        }
      }
      const moved = (await w.moveCourierXlm(server, cfg, from, to.publicKey())) as { hash: string; units: bigint } | null;
      const own = (moved?.units ?? 0n) - lent; // what was there before the loan
      if (moved) {
        await pushHistory(network, me, { at: Date.now(), kind: 'courier', hash: moved.hash, summary: own > 0n ? `Moved ${fmt(moved.units)} XLM from an earlier courier` : `Got back ${fmt(moved.units)} XLM lent to an earlier courier for fees`, ok: true });
      }
      return { xlm: own > 0n ? fmt(own) : '0', tokens, failed };
    }

    case 'getSlippage':
      return (await getMeta()).slippageBps;

    case 'setSlippage': {
      const bps = Math.round(req.bps);
      if (!(bps >= 1 && bps <= MAX_SLIPPAGE_BPS)) throw new Error('slippage must be between 0.01% and 5%');
      await setMeta({ slippageBps: bps });
      return bps;
    }

    case 'quoteSwap': {
      const meta = await getMeta();
      const network = meta.network;
      const bps = Math.round(req.slippageBps);
      if (!(bps >= 1 && bps <= MAX_SLIPPAGE_BPS)) throw new Error('slippage must be between 0.01% and 5%');
      if (req.from === req.to) throw new Error('pick two different tokens');
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const vault = await vaultAddress(network);
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      const from = assets.find((a) => a.code === req.from);
      const to = assets.find((a) => a.code === req.to);
      if (!from || !to) throw new Error('unknown token');
      const units = w.parseUnits(req.amount, from.decimals) as bigint;
      const { out, impactBps, path, venue, chain, fees, curve } = (await w.quoteSwap(server, cfg, { fromSac: from.sac, toSac: to.sac, units })) as {
        out: bigint;
        impactBps: number;
        path: string[];
        venue: 'soroswap' | 'aquarius' | 'sushi' | 'curve';
        chain?: unknown[];
        fees?: number[];
        curve?: { pool: string; i: number; j: number };
      };
      const routerAddr =
        venue === 'aquarius'
          ? (w.AQUARIUS_ROUTER as Record<string, string>)[network]
          : venue === 'sushi'
            ? (w.SUSHI_V3 as Record<string, { router: string }>)[network].router
            : venue === 'curve'
              ? (curve?.pool ?? '')
              : w.SOROSWAP_ROUTER[network];
      const route = path.map((s) => assets.find((a) => a.sac === s)?.code ?? short(s));
      const minOut = (out * BigInt(10_000 - bps)) / 10_000n;
      const warnings: string[] = [];
      // Oracle check (mainnet): compare the pool's price with the median of
      // Reflector, RedStone and Chainlink. Stale feeds are dropped, and feeds
      // that disagree with each other are called out.
      let oracle: SwapPreview['oracle'] = null;
      const prices = (await w.oraclePrices(server, cfg, [from.code, to.code]).catch(() => ({}))) as Record<
        string,
        { usd: number | null; sources: { name: string; usd: number; ageSec: number; used: boolean }[]; spread: number }
      >;
      const pf = prices[from.code];
      const pt = prices[to.code];
      let oracleDisagree = false;
      if (pf?.usd && pt?.usd) {
        const expected = (Number(units) / 10 ** from.decimals) * (pf.usd / pt.usd) * 10 ** to.decimals;
        const deviationPct = ((expected - Number(out)) / expected) * 100;
        const usedNames = [...new Set([...pf.sources, ...pt.sources].filter((s) => s.used).map((s) => s.name))];
        oracle = {
          deviationPct,
          source: `median of ${usedNames.join(', ')}`,
          feeds: [from.code, to.code].map((code) => ({
            code,
            usd: prices[code].usd,
            sources: prices[code].sources.map((s) => ({ name: s.name, usd: s.usd, ageMin: Math.round(s.ageSec / 60), used: s.used })),
          })),
        };
        if (deviationPct > 2) warnings.push(`The pool pays ${deviationPct.toFixed(2)}% less than the oracle median. The pool may be thin or manipulated.`);
        for (const [code, p] of [[from.code, pf], [to.code, pt]] as const) {
          const fresh = p.sources.filter((s) => s.used).length;
          if (fresh < 2) warnings.push(`Only ${fresh} fresh oracle feed for ${code}, so its price is less certain.`);
          if (p.spread > w.ORACLE_SPREAD_LIMIT) {
            oracleDisagree = true;
            warnings.push(`The oracles disagree on ${code} by ${(p.spread * 100).toFixed(1)}%. Check the price elsewhere before swapping.`);
          }
        }
      } else if (network === 'testnet') {
        warnings.push('Testnet has no oracle prices, so the pool price is not cross-checked.');
      } else {
        const missing = [from.code, to.code].filter((c) => !prices[c]?.usd);
        warnings.push(`No oracle price for ${missing.join(' and ')}, so the pool price is not cross-checked.`);
      }
      const impactPct = impactBps / 100;
      if (impactPct > 1) warnings.push(`This trade moves the pool price by ${impactPct.toFixed(2)}%.`);
      if (bps > 100) warnings.push(`High slippage (${bps / 100}%): you may receive up to ${bps / 100}% less than quoted.`);
      const needsAck = impactPct > 5 || (oracle !== null && oracle.deviationPct > 2) || oracleDisagree;
      const prep = await w.prepareVaultSwap(server, cfg, {
        courierPub: courier.publicKey(),
        vault,
        fromSac: from.sac,
        toSac: to.sac,
        units,
        minOut,
        deadlineSec: Math.floor(Date.now() / 1000) + 300,
        path,
        venue,
        chain,
        fees,
        curve,
      });
      const id = crypto.randomUUID();
      const createdAt = Date.now();
      pending.set(id, {
        kind: 'swap',
        summary: `Swapped ${fmt(units, from.decimals)} ${from.code} for at least ${fmt(minOut, to.decimals)} ${to.code}`,
        needsAck,
        ttlMs: SWAP_TTL_MS,
        network,
        vault,
        to: routerAddr,
        code: from.code,
        amount: fmt(units, from.decimals),
        hostFnXdr: prep.hostFnXdr,
        authXdr: prep.authXdr,
        maxFee: prep.feeStroops as bigint,
        createdAt,
      });
      await setMeta({ slippageBps: bps });
      const rate = Number(out) / 10 ** to.decimals / (Number(units) / 10 ** from.decimals);
      const preview: SwapPreview = {
        id,
        fromCode: from.code,
        toCode: to.code,
        amountIn: fmt(units, from.decimals),
        expectedOut: fmt(out, to.decimals),
        minOut: fmt(minOut, to.decimals),
        rate: rate.toPrecision(6),
        slippagePct: bps / 100,
        impactPct,
        oracle,
        route,
        venue: venue === 'aquarius' ? 'Aquarius' : venue === 'sushi' ? 'SushiSwap v3' : venue === 'curve' ? 'Curve' : 'Soroswap',
        calls: prettyCalls(
          prep.calls as Decoded[],
          assets,
          vault,
          w.SOROSWAP_ROUTER[network],
          undefined,
          (w.AQUARIUS_ROUTER as Record<string, string>)[network],
        ),
        feeXlm: fmt(prep.feeStroops as bigint),
        warnings: await withFeeWarning(warnings, prep.feeStroops as bigint, network),
        needsAck,
        expiresAt: createdAt + SWAP_TTL_MS,
      };
      return preview;
    }

    case 'confirmSwap': {
      const p = await confirmed(req.id, 'swap');
      if (p.needsAck && !req.acknowledged) throw new Error('confirm the warning first');
      return (await sendConfirmed(me, req, p, { kind: 'swap' })).hash;
    }

    case 'revealSeed': {
      const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
      await checkPassword(keystore, req.password); // the wallet password guards every reveal
      const meta = await getMeta();
      const acct = (req.accountId && meta.accounts.find((a) => a.id === req.accountId)) || activeAccount(meta);
      if (acct.seedId === PRIMARY) return open(keystore, req.password);
      return open((extraKeystores as Record<string, unknown>)[acct.seedId], req.password);
    }

    case 'listAccounts': {
      const meta = await getMeta();
      const network = meta.network;
      const { server, cfg } = await net(network);
      const list = accountsSynced(meta);
      const main = mainSeedOf(meta);
      const boxes = new Set([PRIMARY, ...Object.keys(((await chrome.storage.local.get('extraKeystores')).extraKeystores ?? {}) as object)]);
      return Promise.all(
        list.map(async (a) => {
          let vault = a.vault[network];
          let xlm: string | null = null;
          try {
            let courier = meta.courierOf?.[a.id]?.[network] ?? null;
            const phrase = await readPhrase(a.seedId);
            if (phrase) {
              const s = await seedFor(a.seedId);
              courier = courierKeypair(s, a.index * COURIER_STRIDE + a.courierIndex[network]).publicKey();
              if (!vault && FACTORY[network]) vault = ((await w.vaultAddressOf(server, cfg, FACTORY[network], vaultKeys(s, a.index).publicKey)) as string) ?? null;
            }
            if (!courier) throw new Error('sealed');
            const [v, c] = await Promise.all([vault ? w.tokenBalance(server, cfg, w.knownAssets(cfg)[0].sac, vault) : 0n, w.accountXlm(server, cfg, courier)]);
            xlm = fmt((v as bigint) + (((c as bigint | null) ?? 0n) as bigint));
          } catch {
            xlm = null;
          }
          return { id: a.id, name: a.name, words: a.seedId === main ? 'main' : a.seedId === PRIMARY ? 'old' : 'other', gone: !boxes.has(a.seedId), active: a.id === meta.activeAccount, vault, xlm, seedId: a.seedId };
        }),
      );
    }

    case 'selectAccount': {
      const meta = await getMeta();
      const target = meta.accounts.find((a) => a.id === req.id);
      if (!target) throw new Error('unknown account');
      if (target.id === meta.activeAccount) return true;
      // another seed may be sealed: it needs the password; the previous seed is then closed
      if (!(await readPhrase(target.seedId))) {
        if (!req.password) throw new PasswordNeededError();
        await storePhrase(target.seedId, await unlockSeed(target.seedId, req.password));
      }
      pending.clear();
      await changeMeta((now) => opened(now, req.id));
      await keepOnlySeeds([target.seedId]);
      return true;
    }

    case 'addAccount': {
      const meta = await getMeta();
      const seedId = mainSeedOf(meta);
      if (!(await readPhrase(seedId))) {
        if (!req.password) throw new PasswordNeededError();
        await storePhrase(seedId, await unlockSeed(seedId, req.password));
      }
      return openNewAccount(seedId, req.name, `Account ${meta.accounts.length + 1}`);
    }

    case 'importAccount': {
      const phrase = normalizeMnemonic(req.mnemonic);
      if (!isValidMnemonic(phrase)) throw new Error('this is not a valid 12- or 24-word seed phrase');
      const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
      const primary = await checkPassword(keystore, req.password); // same password as the wallet
      const extras = (extraKeystores ?? {}) as Record<string, unknown>;
      // Is this seed already here? Compare its first (public) courier address with each
      // seed's, so no other seed has to be opened. Seeds saved by older versions have no
      // address yet: those are opened one at a time, once, and their address is kept.
      const addr = seedAddress(phrase);
      await rememberSeedAddress(PRIMARY, primary);
      for (const [id, box] of Object.entries(extras)) {
        if ((await getMeta()).seedAddr?.[id]) continue;
        await rememberSeedAddress(id, (await open(box, req.password)) as string);
      }
      const meta = await getMeta();
      const known = Object.entries(meta.seedAddr ?? {}).filter(([, a]) => a === addr).map(([id]) => id);
      const here = known.find((id) => id === PRIMARY || extras[id]);
      if (here === mainSeedOf(meta)) throw new Error('this seed phrase is already in the wallet: use Create a new account for another account from it');
      if (here) {
        // the words from before a key change, or another phrase of this wallet: its next account, for example one that was removed
        await storePhrase(here, phrase);
        return openNewAccount(here, req.name, `Account ${meta.accounts.length + 1}`);
      }
      // an account can still be listed whose words were lost from this browser: they come back to it
      const lost = meta.accounts.find((a) => known.includes(a.seedId));
      const seedId = lost?.seedId ?? `s${Date.now().toString(36)}`;
      await chrome.storage.local.set({ extraKeystores: { ...extras, [seedId]: await seal(phrase, req.password) } });
      await storePhrase(seedId, phrase);
      await rememberSeedAddress(seedId, phrase, addr);
      if (!lost) return openNewAccount(seedId, req.name, `Imported ${meta.accounts.filter((a) => ![PRIMARY, mainSeedOf(meta)].includes(a.seedId)).length + 1}`);
      pending.clear();
      await changeMeta((now) => opened(now, lost.id));
      await keepOnlySeeds([seedId]);
      return lost.id;
    }

    case 'renameAccount': {
      const meta = await getMeta();
      const name = req.name.trim().slice(0, 24);
      if (!name) throw new Error('enter a name');
      await setMeta({ accounts: accountsSynced(meta).map((a) => (a.id === req.id ? { ...a, name } : a)) });
      return true;
    }

    case 'removeAccount': {
      const meta = await getMeta();
      const target = meta.accounts.find((a) => a.id === req.id);
      if (!target) throw new Error('unknown account');
      if (target.id === meta.accounts[0].id) throw new Error('the first account cannot be removed');
      if (meta.rotating?.accountId === req.id) throw new Error('the key change of this account is not finished yet, wait until it is');
      const rest = meta.accounts.filter((a) => a.id !== req.id);
      const next = meta.activeAccount === req.id ? rest[0] : activeAccount(meta);
      // the next account's seed may still be sealed: it is opened (with the password) before anything is removed
      if (!(await readPhrase(next.seedId))) {
        if (!req.password) throw new PasswordNeededError();
        await storePhrase(next.seedId, await unlockSeed(next.seedId, req.password));
      }
      const last = target.seedId !== PRIMARY && !rest.some((a) => a.seedId === target.seedId); // nobody else needs its words
      pending.clear();
      await changeMeta((now) => ({
        ...opened(now, next.id),
        accounts: accountsSynced(now).filter((a) => a.id !== req.id),
        ...(last && { seedAddr: without(now.seedAddr, target.seedId), ...(mainSeedOf(now) === target.seedId && { mainSeed: rest[0].seedId }) }),
      }));
      await keepOnlySeeds([next.seedId]);
      if (last) {
        const { extraKeystores } = await chrome.storage.local.get('extraKeystores');
        await chrome.storage.local.set({ extraKeystores: without(extraKeystores as Record<string, unknown>, target.seedId) });
      }
      return true;
    }

    case 'fundFromAccount': {
      // Pays the active account's courier from another account's courier (both Ed25519, classic payment).
      const meta = await getMeta();
      const network = meta.network;
      const from = accountsSynced(meta).find((a) => a.id === req.fromId);
      if (!from || from.id === meta.activeAccount) throw new Error('pick another account to pay from');
      let fromPhrase = await readPhrase(from.seedId);
      if (!fromPhrase) {
        if (!req.password) throw new PasswordNeededError();
        fromPhrase = await unlockSeed(from.seedId, req.password); // used for this payment only, not kept
      }
      const s = seedFromMnemonic(fromPhrase) as Uint8Array;
      const fromCourier = courierKeypair(s, from.index * COURIER_STRIDE + from.courierIndex[network]);
      if (from.seedId !== activeAccount(meta).seedId) s.fill(0);
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const units = w.parseUnits(req.amount, 7) as bigint;
      const spare = ((await w.spendableXlm(server, fromCourier.publicKey())) as bigint) - BigInt(w.COURIER_FEE_CUSHION_XLM * 1e7);
      if (units <= 0n) throw new Error('enter an amount above 0');
      if (units > spare) throw new Error(`${from.name}'s courier can spare at most ${fmt(spare > 0n ? spare : 0n)} XLM`);
      const moved = (await w.payCourier(server, cfg, fromCourier, courier.publicKey(), units)) as { hash: string };
      await pushHistory(network, me, { at: Date.now(), kind: 'courier', hash: moved.hash, summary: `Received ${fmt(units)} XLM from ${from.name}`, ok: true });
      return moved.hash;
    }

    case 'setAutoLock': {
      const minutes = Math.max(1, Math.min(240, Math.round(req.minutes)));
      await setMeta({ autoLockMin: minutes });
      await touch();
      return minutes;
    }

    case 'history': {
      const meta = await getMeta();
      const network = meta.network;
      const local = meta.history[network];
      const vault = meta.vault[network];
      if (!vault) return local;
      const cache = await readIncoming(network, vault);
      const { courier } = await keysFor(network).catch(() => ({ courier: null }));
      const own = [vault, ...(courier ? [courier.publicKey()] : [])];
      const cfg = networkConfig(network);
      // A swap's output also arrives as a transfer; the swap entry already covers it.
      const ownTx = new Set(local.map((h) => h.hash));
      const incoming = incomingToHistory((cache?.items ?? []).filter((i) => i.code && !ownTx.has(i.hash)), vault, knownAddresses(meta, network, cache, own), cfg, cache?.tokens);
      return [...local, ...incoming].sort((a, b) => b.at - a.at);
    }

    case 'scanIncoming': {
      const { network } = await getMeta();
      const vault = await vaultAddress(network);
      const { courier } = await keysFor(network);
      const key = `${network}:${vault}:${courier.publicKey()}`;
      let running = scans.get(key); // the home screen and the Activity tab may ask at the same time: one scan answers both
      if (!running) {
        running = scanIncoming(network, vault, courier.publicKey()).finally(() => scans.delete(key));
        scans.set(key, running);
      }
      return running;
    }

    case 'otherTokens': {
      // Tokens in the vault that STEQ does not list: the ones that arrived and the ones the user added.
      const meta = await getMeta();
      const network = meta.network;
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const added = meta.otherTokens?.[network] ?? [];
      const hidden = new Set([...(meta.hiddenTokens?.[network] ?? []), ...added.map((t) => t.contract)]);
      const seen = Object.values((await readIncoming(network, vault))?.tokens ?? {}).filter((t) => !t.launch && !hidden.has(t.contract));
      const all = [...added, ...seen.slice(-60)];
      const held = (await otherBalances(server, cfg, all.map((t) => t.contract), vault)) as Record<string, bigint>;
      const out: OtherToken[] = all
        .map((t) => ({ contract: t.contract, code: t.code, name: t.name, decimals: t.decimals, issuer: t.issuer, amount: fmt(held[t.contract] ?? 0n, t.decimals), added: added.includes(t), poses: posesAs(t.code, cfg) }))
        .filter((t) => t.added || t.amount !== '0');
      return out;
    }

    case 'addToken': {
      const meta = await getMeta();
      const network = meta.network;
      const { server, cfg } = await net(network);
      const contract = tokenContract(cfg, req.token) as string;
      const listed = (w.knownAssets(cfg) as { code: string; sac: string }[]).find((a) => a.sac === contract);
      if (listed) throw new Error(`STEQ already shows ${listed.code}`);
      const t = await describeToken(network, server, cfg, contract);
      if (!t) throw new Error(`no token answers at this contract on ${network}`);
      if (t.launch) throw new Error(`${t.code} is a launchpad token: it shows up by itself when your vault holds it`);
      await changeMeta((now) => ({
        otherTokens: { ...now.otherTokens, [network]: [...(now.otherTokens?.[network] ?? []).filter((x) => x.contract !== contract), t] },
        hiddenTokens: { ...now.hiddenTokens, [network]: (now.hiddenTokens?.[network] ?? []).filter((c) => c !== contract) },
      }));
      return true;
    }

    case 'hideToken': {
      const { network } = await getMeta();
      await changeMeta((now) => ({
        otherTokens: { ...now.otherTokens, [network]: (now.otherTokens?.[network] ?? []).filter((x) => x.contract !== req.contract) },
        hiddenTokens: { ...now.hiddenTokens, [network]: [...new Set([...(now.hiddenTokens?.[network] ?? []), req.contract])].slice(-500) },
      }));
      return true;
    }

    case 'dappGet': {
      const r = dappRequests.get(req.id);
      if (!r) throw new Error('this request is no longer open');
      return { id: r.id, origin: r.origin, method: r.method, network: r.network };
    }

    case 'dappPrepare': {
      const r = dappRequests.get(req.id);
      if (!r) throw new Error('this request is no longer open');
      return prepareDapp(r).catch((e: unknown) => {
        throw new Error(plainly(e, r.network));
      });
    }

    case 'dappDecide': {
      const r = dappRequests.get(req.id);
      if (!r) throw new Error('this request is no longer open');
      if (!req.approve) {
        finishDapp(req.id);
        await refuse(r, 'the user rejected the request');
        return true;
      }
      if (r.method !== 'connect' && !r.prepared) throw new Error('review the request first');
      try {
        const result = await executeDapp(r, req);
        finishDapp(req.id);
        r.resolve(result);
      } catch (e) {
        if (e instanceof FeeTooHighError) throw e; // nothing signed: the window asks about the new fee
        finishDapp(req.id);
        r.reject(new DappError(-1, errorText(e))); // the site's developer gets the technical words
        throw new Error(plainly(e, r.network));
      }
      return true;
    }

    case 'permissions': {
      const { network } = await getMeta();
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      if (!(await vaultLive(network, server, cfg, vault))) return { permissions: [], complete: true };
      const { list, left, latest, complete } = await openPermissionsOf(network, vault);
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      const permissions: SpendingPermission[] = [];
      for (const [i, p] of list.entries()) {
        if (left[i] <= 0n) continue;
        const known = assets.find((a) => a.sac === p.contract);
        const token = p.kind !== 'token' ? null : (known ?? (await otherToken(await getMeta(), network, vault, p.contract)) ?? (await describeToken(network, server, cfg, p.contract).catch(() => null)));
        const what =
          p.kind === 'nftAll'
            ? `every NFT you hold in ${short(p.contract)}`
            : p.kind === 'nft'
              ? `NFT #${p.tokenId} of ${short(p.contract)}`
              : left[i] >= 10n ** 24n
                ? `all of your ${token?.code ?? `tokens of ${short(p.contract)}`} (no limit)`
                : token
                  ? `up to ${fmt(left[i], token.decimals)} ${token.code}`
                  : `up to ${left[i]} units of the token ${short(p.contract)}`;
        permissions.push({ id: [p.kind, p.contract, p.tokenId ?? '', p.spender].join('|'), what, code: known?.code ?? null, spender: p.spender, site: p.origin ?? null, ends: untilText(p.until, latest) as string });
      }
      return { permissions, complete };
    }

    case 'prepareRevoke': {
      const { network } = await getMeta();
      const { courier } = await keysFor(network);
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const [kind, contract, tokenId, spender] = req.id.split('|');
      const p = { kind, contract, spender, tokenId: Number(tokenId) };
      const latest = Number((await (server as AnyServer).getLatestLedger()).sequence);
      const { func, expected } = revokeCall(vault, p, latest) as { func: unknown; expected: unknown };
      const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
      if (!matchesExpectedCalls(prep.calls, [expected])) throw new Error('this contract asked your vault to authorize more than taking the permission back; STEQ refused to sign it');
      const id = crypto.randomUUID();
      const maxFee = prep.feeStroops as bigint;
      pending.set(id, { kind: 'revoke', summary: `Took back a spending permission from ${spender}`, ttlMs: SEND_TTL_MS, network, vault, to: contract, code: '', amount: '0', hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, createdAt: Date.now(), maxFee });
      const preview: MarketPreview = {
        id,
        title: 'Take back permission',
        details: [{ label: 'Spender', value: spender }, { label: 'Contract', value: contract }],
        calls: prettyCalls(prep.calls as Decoded[], w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[], vault, null, courier.publicKey()),
        feeXlm: fmt(maxFee),
        warnings: await withFeeWarning([], maxFee, network),
      };
      return preview;
    }

    case 'confirmRevoke': {
      return (await sendConfirmed(me, req, await confirmed(req.id, 'revoke'))).hash;
    }

    case 'listSites': {
      const sites = await getSites();
      return Object.entries(sites).map(([origin, s]) => ({ origin, connectedAt: s.connectedAt }));
    }

    case 'removeSite': {
      const sites = await getSites();
      delete sites[req.origin];
      await setSites(sites);
      return true;
    }

    case 'nfts': {
      const meta = await getMeta();
      const network = meta.network;
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      if (!(await w.vaultExists(server, cfg, vault))) return { collections: [], scanError: false, demo: (w.DEMO_NFT as Record<string, string>)[network] ?? null };
      const { collections, ours, demo, scanError, more } = await findNfts(meta, network, server, cfg, vault);
      const spam = await Promise.all(
        collections.map((c: object) => {
          const col = c as unknown as { contract: string; name: string; tokens: { id: number }[] };
          return ours.has(col.contract) ? null : spamCheck(network, server, cfg, vault, col).catch(() => null);
        }),
      );
      return { collections: collections.map((c: object, i: number) => ({ ...c, spam: spam[i] })), scanError, more, demo };
    }

    case 'courierNfts': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      return await courierNftsOf(meta, meta.network, server, cfg, courier.publicKey());
    }

    case 'moveCourierNft': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const vault = await vaultAddress(meta.network);
      await vaultReady(meta.network, server, cfg, vault);
      const tokenId = Number(req.tokenId);
      if (!StrKey.isValidContract(req.contract) || !Number.isInteger(tokenId) || tokenId < 0) throw new Error('invalid NFT');
      const { hash } = (await w.courierNftTransfer(server, cfg, courier, req.contract, vault, tokenId)) as { hash: string };
      await pushHistory(meta.network, me, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${String(req.name ?? 'NFT').slice(0, 60)} #${tokenId} from courier to vault`, ok: true });
      return hash;
    }

    case 'addNftCollection': {
      const meta = await getMeta();
      const network = meta.network;
      const contract = req.contract.trim();
      if (!StrKey.isValidContract(contract)) throw new Error('an NFT collection is a contract address (C...)');
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const col = await w.nftCollection(server, cfg, contract, vault);
      if (!col) throw new Error('this contract does not answer like an NFT collection (name and a u32 balance)');
      const list = meta.nftCollections[network] ?? [];
      if (!list.includes(contract)) await setMeta({ nftCollections: { ...meta.nftCollections, [network]: [...list, contract] } });
      return true;
    }

    case 'removeNftCollection': {
      const meta = await getMeta();
      const list = (meta.nftCollections[meta.network] ?? []).filter((c) => c !== req.contract);
      await setMeta({ nftCollections: { ...meta.nftCollections, [meta.network]: list } });
      return true;
    }

    case 'mintDemoNft': {
      const meta = await getMeta();
      const network = meta.network;
      const demo = (w.DEMO_NFT as Record<string, string>)[network];
      if (!demo) throw new Error('the free mint collection is not deployed on this network yet');
      const { courier, vk } = await keysFor(network);
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      {
        const [held, max] = await Promise.all([
          w.readCall(server, cfg, demo, 'balance', [new Address(vault).toScVal()]).catch(() => 0),
          w.readCall(server, cfg, demo, 'max_per_owner').catch(() => 3),
        ]);
        if (Number(held) >= Number(max)) throw new Error(`this vault already has the ${max} free STEQ Genesis NFTs it can mint`);
      }
      const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func: w.nftCall(demo, 'mint', [new Address(vault).toScVal()]) });
      if (prep.calls.length && !matchesExpectedCalls(prep.calls, [{ contract: demo, fn: 'mint', args: [vault] }])) throw new Error('unexpected authorization for the mint; STEQ refused to sign it');
      const { hash } = await sendNoted({ network, accountId: me, courier: courier.publicKey(), kind: 'send', summary: 'Minted a free STEQ Genesis NFT into your vault' }, (onSend) =>
        w.sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: vk.secretKey, hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, maxFee: approvedFee(undefined, req, network), onSend }),
      );
      return hash;
    }

    case 'prepareNftSend': {
      const meta = await getMeta();
      const network = meta.network;
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const vault = await vaultAddress(network);
      const to = req.to.trim();
      if (!StrKey.isValidEd25519PublicKey(to) && !StrKey.isValidContract(to)) throw new Error('not a valid Stellar address (G... or C...)');
      if (to === vault) throw new Error('that is your own vault');
      const tokenId = Number(req.tokenId);
      if (!Number.isInteger(tokenId) || tokenId < 0) throw new Error('invalid token id');
      const warnings: string[] = [];
      const contact = meta.contacts.find((c) => c.address === to);
      const toCourier = to === courier.publicKey();
      if (!toCourier && !contact && !meta.sentTo[network].includes(to)) warnings.push('You have never sent to this address. Check the first and last characters.');
      {
        const cache = await readIncoming(network, vault);
        const twin = knownAddresses(meta, network, cache, [vault, courier.publicKey()]).find((k) => lookalike(k, to));
        if (twin) warnings.unshift(`Danger: this address starts and ends like ${short(twin)}, an address you used before, but it is a different address. This is how address-poisoning scams work.`);
      }
      if (toCourier) warnings.push('Your courier is an Ed25519 account: an NFT there is not protected by ML-DSA-87.');
      if (StrKey.isValidContract(to)) {
        const warning = (await checkContract(server, network, to, knownContracts(network, cfg))) as string | null;
        if (warning) warnings.unshift(warning);
      } else if (!toCourier) await notToAnExchange(network, server, cfg, to, 'NFTs');
      const func = w.nftCall(req.contract, 'transfer', [new Address(vault).toScVal(), new Address(to).toScVal(), xdr.ScVal.scvU32(tokenId)]);
      const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
      // Anyone can drop an "NFT" into a vault. Sign only the transfer itself: a contract
      // that asks the vault for anything more (such as a hidden payment) is refused.
      if (prep.calls.length && !matchesExpectedCalls(prep.calls, [{ contract: req.contract, fn: 'transfer', args: [vault, to, tokenId] }])) {
        throw new Error('this NFT contract asked your vault to authorize more than the transfer itself (for example a payment). It may be a scam NFT that someone sent you; STEQ refused to sign it.');
      }
      const label = String(req.name ?? 'NFT').slice(0, 60);
      const id = crypto.randomUUID();
      pending.set(id, {
        kind: 'nft',
        summary: `Sent ${label} #${tokenId} to ${to}`,
        ttlMs: SEND_TTL_MS,
        network,
        vault,
        to,
        code: label,
        amount: '1',
        hostFnXdr: prep.hostFnXdr,
        authXdr: prep.authXdr,
        maxFee: prep.feeStroops as bigint,
        createdAt: Date.now(),
      });
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      return {
        id,
        to,
        contactName: contact?.name,
        calls: prettyCalls(prep.calls as Decoded[], assets, vault, null, courier.publicKey()),
        feeXlm: fmt(prep.feeStroops as bigint),
        warnings: await withFeeWarning(warnings, prep.feeStroops as bigint, network),
      };
    }

    case 'market': {
      const meta = await getMeta();
      const network = meta.network;
      const market = (w.MARKETPLACE as Record<string, string | null>)[network] ?? null;
      const vault = await vaultAddress(network);
      const { reader: server, cfg } = await net(network);
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      const payTokens = assets.filter((a) => a.code === 'XLM' || a.code === 'USDC').map((a) => ({ code: a.code, sac: a.sac }));
      if (!market) return { market: null, vault, collections: [], listings: [], payTokens, total: 0, shown: 0 };
      // Collections STEQ ships are read from their own index, so no amount of
      // listings elsewhere can push them out; everything else up to 500 listings.
      const known = knownCollections(network);
      const pricing = (network === 'mainnet' ? w.usdPrices(server, cfg, ['XLM', 'USDC']).catch(() => ({})) : Promise.resolve({})) as Promise<Record<string, { usd: number }>>;
      const pages = (await Promise.all([
        w.marketListingsPage(server, cfg, market, { max: 500 }),
        ...[...known].map((nft) => w.marketListingsPage(server, cfg, market, { nft, max: 1000 }).catch(() => ({ items: [], total: 0 }))),
      ])) as { items: RawListing[]; total: number }[];
      const byId = new Map<string, RawListing>();
      for (const p of pages) for (const l of p.items) byId.set(l.id, l);
      const raw = [...byId.values()];
      const totalAll = pages[0].total;
      const demo = (w.DEMO_NFT as Record<string, string>)[network];
      const contracts = [...new Set([...(demo ? [demo] : []), ...raw.map((l) => l.nft)])];
      const [prices, info, statsRead] = await Promise.all([
        pricing,
        Promise.all(contracts.map((c) => collectionInfo(server, cfg, network, c))),
        Promise.all(contracts.map((c) => w.marketStats(server, cfg, market, c).catch(() => ({ sales: 0, volume: {} })))),
      ]);
      const stats = statsRead as { sales: number; volume: Record<string, bigint> }[];
      const tokenOf = (sac: string) => assets.find((a) => a.sac === sac);
      const listings = raw.map((l) => {
        const t = tokenOf(l.payToken);
        const amount = fmt(l.price, t?.decimals ?? 7);
        const usd = t && prices[t.code] ? prices[t.code].usd * Number(amount) : null;
        return {
          id: l.id,
          seller: l.seller,
          nft: l.nft,
          collection: info[contracts.indexOf(l.nft)]?.name ?? short(l.nft),
          tokenId: l.tokenId,
          payToken: l.payToken,
          payCode: t?.code ?? short(l.payToken),
          price: amount,
          priceUnits: l.price.toString(),
          usd,
          listedAt: l.listedAt,
          mine: l.seller === vault,
          known: known.has(l.nft),
        };
      });
      // Collections that are not STEQ's: flag lookalikes and NFTs whose transfer asks for more than itself.
      const spamOf = new Map<string, string | null>();
      await Promise.all(
        contracts.map(async (c, i) => {
          if (known.has(c)) return spamOf.set(c, null);
          const l = raw.find((x) => x.nft === c && x.seller !== vault);
          spamOf.set(c, await marketSpam(network, server, cfg, market, vault, info[i]?.name ?? '', l));
        }),
      );
      for (const l of listings) (l as { spam?: string | null }).spam = spamOf.get(l.nft) ?? null;
      const collections = contracts.map((c, i) => {
        const mine = listings.filter((l) => l.nft === c);
        const floors = new Map<string, bigint>();
        for (const l of raw.filter((x) => x.nft === c)) floors.set(l.payToken, floors.has(l.payToken) ? (l.price < floors.get(l.payToken)! ? l.price : floors.get(l.payToken)!) : l.price);
        const floor = [...floors.entries()].map(([sac, units]) => `${fmt(units, tokenOf(sac)?.decimals ?? 7)} ${tokenOf(sac)?.code ?? short(sac)}`).join(' · ') || null;
        const volume = Object.entries(stats[i].volume).map(([sac, units]) => `${fmt(BigInt(units), tokenOf(sac)?.decimals ?? 7)} ${tokenOf(sac)?.code ?? short(sac)}`);
        return { contract: c, name: info[i]?.name ?? short(c), symbol: info[i]?.symbol ?? '', listed: mine.length, floor, sales: stats[i].sales, volume, known: known.has(c), spam: spamOf.get(c) ?? null };
      });
      return keepSeen('market', network, vault, { market, vault, collections, listings, payTokens, total: totalAll, shown: raw.length });
    }

    case 'launchpad': {
      const meta = await getMeta();
      const network = meta.network;
      const lp = (w.LAUNCHPAD as Record<string, string | null>)[network] ?? null;
      const vault = await vaultAddress(network);
      const { reader: server, cfg } = await net(network);
      const list = w.LAUNCH_QUOTES[network] as { code: string; sac: string }[];
      // the vault's XLM lives in the account-like SAC balance; read it the usual way
      const xlmQ = list.find((q) => q.code === 'XLM');
      const reading = lp ? (w.launchpadPools(server, cfg, lp) as Promise<{ items: RawPool[]; total: number }>) : null;
      reading?.catch(() => undefined); // handled where it is awaited
      const [usd, bals, xlm] = await Promise.all([
        quoteUsdPrices(network, server, cfg),
        w.launchBalances(server, list.map((q) => q.sac), vault).catch(() => ({})) as Promise<Record<string, bigint>>,
        xlmQ ? (w.tokenBalance(server, cfg, xlmQ.sac, vault).catch(() => 0n) as Promise<bigint>) : 0n,
      ]);
      if (xlmQ) bals[xlmQ.sac] = xlm;
      const quotes = list.map((q) => ({ code: q.code, sac: q.sac, usd: usd[q.code] ?? null, balance: fmt(bals[q.sac] ?? 0n) }));
      const base = { vault, quotes, maxBuyUsd: MAX_LAUNCH_BUY_USD[network], reserved: w.LAUNCH_RESERVED_SYMBOLS as string[], startUsd: w.LAUNCH_START_USD as number };
      if (!lp || !reading) return { launchpad: null, ...base, pools: [], total: 0 };
      const { items, total } = await reading;
      // this vault's liquidity shares in each graduation pair
      const shares: Record<string, bigint> = {};
      const [held, logos] = await Promise.all([
        w.launchBalances(server, items.map((p) => p.token), vault).catch(() => ({})) as Promise<Record<string, bigint>>,
        logosOf(network, server, items.map((p) => p.token)),
        ...items
          .filter((p) => p.graduated)
          .map(async (p) => {
            shares[p.token] = ((await w.launchpadShare(server, cfg, lp, p.token, p.quote, vault).catch(() => 0n)) as bigint) ?? 0n;
          }),
      ]);
      const pools = items.map((p) => ({ ...toLaunchPool(p, vault, usd, held[p.token] ?? 0n, network, shares[p.token] ?? 0n), logo: logos[p.token] ?? null }));
      return keepSeen('launchpad', network, vault, { launchpad: lp, ...base, pools, total });
    }

    case 'launchDetail': {
      const meta = await getMeta();
      const network = meta.network;
      const lp = (w.LAUNCHPAD as Record<string, string | null>)[network];
      if (!lp) throw new Error('the launchpad is not deployed on this network yet');
      const vault = await vaultAddress(network);
      const { reader: server, cfg } = await net(network);
      const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
      if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
      const usd = await quoteUsdPrices(network, server, cfg);
      const held = ((await w.launchBalances(server, [raw.token], vault).catch(() => ({}))) as Record<string, bigint>)[raw.token] ?? 0n;
      const myShares = raw.graduated ? ((await w.launchpadShare(server, cfg, lp, raw.token, raw.quote, vault).catch(() => 0n)) as bigint) : 0n;
      const pool = { ...toLaunchPool(raw, vault, usd, held, network, myShares), logo: (await logosOf(network, server, [raw.token]))[raw.token] ?? null };
      const { trades, partial } = await launchTradesOf(network, server, cfg, lp, raw);
      const start = { t: raw.createdAt, price: Number(raw.virtualReserve) / Number(w.LAUNCH_SUPPLY) };
      const info = (await w.launchpadInfo(server, cfg, lp, raw.token).catch(() => null)) as Record<string, string> | null;
      const devHeld = ((await w.launchBalances(server, [raw.token], raw.creator).catch(() => ({}))) as Record<string, bigint>)[raw.token] ?? 0n;
      // what the vault can spend in this pool's quote asset
      const qBal = pool.quoteCode === 'XLM' ? ((await w.tokenBalance(server, cfg, raw.quote, vault).catch(() => 0n)) as bigint) : (((await w.launchBalances(server, [raw.quote], vault).catch(() => ({}))) as Record<string, bigint>)[raw.quote] ?? 0n);
      return {
        pool,
        info,
        quoteBalance: fmt(qBal),
        devHolding: fmt(devHeld),
        devShare: Number((devHeld * 1_000_000n) / (w.LAUNCH_SUPPLY as bigint)) / 10_000,
        trades: [...trades].reverse().slice(0, 50),
        points: partial ? trades.map((t) => ({ t: Math.floor(t.at / 1000), price: t.priceQuote })) : [start, ...trades.map((t) => ({ t: Math.floor(t.at / 1000), price: t.priceQuote }))],
        partial,
      };
    }

    case 'launchHolders': {
      const meta = await getMeta();
      const network = meta.network;
      const lp = (w.LAUNCHPAD as Record<string, string | null>)[network];
      if (!lp) throw new Error('the launchpad is not deployed on this network yet');
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
      if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
      const { addrs, partial } = await launchHolderAddresses(network, server, raw);
      // the launchpad holds the curve's tokens (and, once graduated, its STEQ DEX pairs'); the dev and your vault are always checked
      const candidates = [...new Set([...addrs, lp, raw.creator, ...(vault ? [vault] : [])])];
      const bal = (await w.launchHolderBalances(server, raw.token, candidates)) as Record<string, bigint>;
      const supply = raw.supply > 0n ? raw.supply : (w.LAUNCH_SUPPLY as bigint);
      const held = candidates.filter((a) => (bal[a] ?? 0n) > 0n).sort((a, b) => (bal[b] > bal[a] ? 1 : bal[b] < bal[a] ? -1 : 0));
      return {
        count: held.length,
        partial,
        holders: held.slice(0, 100).map((a) => ({
          address: a,
          amount: fmt(bal[a]),
          pct: Number((bal[a] * 10_000_000n) / supply) / 100_000,
          label: a === lp ? (raw.graduated ? 'pair' : 'curve') : a === raw.creator ? 'dev' : a === vault ? 'you' : null,
        })),
      };
    }

    case 'launchSymbol': {
      const meta = await getMeta();
      const lp = (w.LAUNCHPAD as Record<string, string | null>)[meta.network];
      const symbol = String(req.symbol ?? '').trim().toUpperCase();
      if (!lp || !symbol) return { taken: null, reserved: false };
      if ((w.LAUNCH_RESERVED_SYMBOLS as string[]).includes(symbol)) return { taken: null, reserved: true };
      const { server, cfg } = await net(meta.network);
      return { taken: ((await w.launchTokenOf(server, cfg, lp, symbol).catch(() => null)) as string | null) ?? null, reserved: false };
    }

    case 'launchQuote': {
      const meta = await getMeta();
      const lp = (w.LAUNCHPAD as Record<string, string | null>)[meta.network];
      if (!lp) throw new Error('the launchpad is not deployed on this network yet');
      const { server, cfg } = await net(meta.network);
      const units = w.parseUnits(req.amount, 7) as bigint;
      return fmt((await w.launchpadQuote(server, cfg, lp, req.side, req.token, units)) as bigint);
    }

    case 'prepareLaunch': {
      const meta = await getMeta();
      const network = meta.network;
      const lp = (w.LAUNCHPAD as Record<string, string | null>)[network];
      if (!lp) throw new Error('the launchpad is not deployed on this network yet');
      const { courier } = await keysFor(network);
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const known = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      // the launchpad's quote assets read by name in the review (testnet ones are test versions)
      const assets = [...known, ...(w.LAUNCH_QUOTES[network] as { code: string; sac: string }[]).filter((q) => !known.some((k) => k.sac === q.sac)).map((q) => ({ code: q.code, sac: q.sac, decimals: 7 }))];
      const capUsd = MAX_LAUNCH_BUY_USD[network];
      const warnings: string[] = [];
      const details: { label: string; value: string }[] = [];
      let func: unknown;
      let title: string;
      let summary: string;
      let check: (calls: Decoded[]) => boolean;
      const usdOf = async (code: string) => ((await w.launchOraclePrice(server, cfg, network, code).catch(() => null)) as { usd: number } | null)?.usd ?? null;
      const capCheck = (units: bigint, code: string, usd: number | null) => {
        if (capUsd === null || usd === null) return;
        if ((Number(units) / 1e7) * usd > capUsd) throw new Error(`the launchpad is new: one buy can spend at most $${capUsd} (about ${(capUsd / usd).toPrecision(4)} ${code}) for now`);
      };
      const have = async (sac: string) => (await w.tokenBalance(server, cfg, sac, vault)) as bigint;
      if (req.action === 'launch') {
        const q = (w.LAUNCH_QUOTES[network] as { code: string; sac: string }[]).find((x) => x.code === String(req.quote ?? 'XLM'));
        if (!q) throw new Error('choose what the pool trades against: XLM, USDC, EURC or USDT0');
        const qUsd = await usdOf(q.code);
        if (!qUsd) throw new Error(`the price oracle has no fresh ${q.code} price right now, so the launch cannot start at $3,200; try again in a few minutes or pick another asset`);
        const name = String(req.name ?? '').trim().replace(/\s+/g, ' ');
        const symbol = String(req.symbol ?? '').trim().toUpperCase();
        if (!name || name.length > 32) throw new Error('give the token a name of 1 to 32 characters');
        if (!/^[A-Z0-9]{1,12}$/.test(symbol)) throw new Error('the symbol is 1 to 12 letters A-Z or digits');
        if ((w.LAUNCH_RESERVED_SYMBOLS as string[]).includes(symbol)) throw new Error(`${symbol} is the symbol of a real asset: the launchpad does not allow it`);
        const taken = (await w.launchTokenOf(server, cfg, lp, symbol)) as string | null;
        if (taken) throw new Error(`a token with the symbol ${symbol} was already launched (${short(taken)}); every symbol can be launched once`);
        const feeBps = Number(req.feeBps);
        if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > w.LAUNCH_MAX_CREATOR_FEE_BPS) throw new Error('the dev fee is 0% to 1%');
        const firstBuy = req.firstBuy && Number(req.firstBuy) > 0 ? (w.parseUnits(req.firstBuy, 7) as bigint) : 0n;
        capCheck(firstBuy, q.code, qUsd);
        const qHave = await have(q.sac);
        if (firstBuy > qHave) throw new Error(`your vault has ${fmt(qHave)} ${q.code}`);
        // the first buy runs on a fresh pool: its result follows from the oracle price the
        // launch will read (a tick of the price can move it a little, hence 1% room)
        const virtual = BigInt(Math.floor(((w.LAUNCH_START_USD as number) / qUsd) * 1e7));
        const creatorFee = (firstBuy * BigInt(feeBps)) / 10_000n; // booked for the dev (you), claimable later
        const net_ = firstBuy - creatorFee - (firstBuy * BigInt(w.LAUNCH_POOL_FEE_BPS)) / 10_000n;
        const out = firstBuy > 0n ? ((w.LAUNCH_SUPPLY as bigint) * net_) / (virtual + net_) : 0n;
        if (out * 10_000n > (w.LAUNCH_SUPPLY as bigint) * (w.LAUNCH_MAX_FIRST_BUY_BPS as bigint)) {
          throw new Error(`your first buy can take at most 5% of the supply: about ${maxFirstBuy(qUsd, feeBps)!.toPrecision(4)} ${q.code} with a ${(feeBps / 100).toFixed(2)}% dev fee`);
        }
        const minOut = (out * 99n) / 100n;
        const logo = req.logo ? base64ToBytes(checkLogo(req.logo)) : new Uint8Array(0);
        const info = checkInfo(req.info);
        const salt = crypto.getRandomValues(new Uint8Array(32));
        func = w.launchpadCalls.launch(lp, { vault, name, symbol, quote: q.sac, feeBps, logo, info, salt, firstBuy, minOut });
        check = (calls) => {
          if (calls.length !== 1) return false;
          const c = calls[0];
          if (c.contract !== lp || c.fn !== 'launch' || c.args.length !== 10) return false;
          if (String(c.args[0]) !== vault || String(c.args[1]) !== name || String(c.args[2]) !== symbol || String(c.args[3]) !== q.sac || Number(c.args[4]) !== feeBps) return false;
          if (!sameBytes(c.args[5], logo) || BigInt(c.args[8] as bigint) !== firstBuy || BigInt(c.args[9] as bigint) !== minOut) return false;
          const gotInfo = (c.args[6] ?? {}) as Record<string, unknown>;
          if ((Object.keys(info) as (keyof typeof info)[]).some((k) => String(gotInfo[k] ?? '') !== info[k])) return false;
          if (firstBuy === 0n) return c.subs.length === 0;
          const pay = { contract: q.sac, fn: 'transfer', args: [vault, lp, firstBuy] };
          return matchesExpectedCalls([{ ...c, args: [] }], [{ contract: lp, fn: 'launch', args: [], subs: [pay] }]);
        };
        title = `Launch ${symbol}`;
        summary = `Launched ${symbol} (${q.code} pool)${firstBuy > 0n ? ` and bought with ${fmt(firstBuy)} ${q.code}` : ''}`;
        details.push(
          { label: 'Token', value: `${name} (${symbol})` },
          { label: 'Supply', value: '1,000,000,000, fixed: no mint, no admin' },
          { label: 'Pool trades against', value: q.code },
          { label: 'Starting market value', value: `$3,200 (about ${fmt(virtual)} ${q.code} of virtual liquidity at $${qUsd.toPrecision(5)})` },
          { label: 'Your dev fee', value: `${(feeBps / 100).toFixed(2)}% of every trade, in ${q.code}, claimable by you, fixed forever` },
          { label: 'Pool fee', value: '0.3%, stays in the pool' },
        );
        if (firstBuy > 0n) details.push({ label: 'Your first buy', value: `${fmt(firstBuy)} ${q.code} → about ${fmt(out)} ${symbol} (at least ${fmt(minOut)})` });
        if (logo.length) details.push({ label: 'Logo', value: `${(logo.length / 1024).toFixed(1)} KB image, stored on chain, never replaceable` });
        if (info.description) details.push({ label: 'Description', value: info.description });
        for (const [k, label] of [['website', 'Website'], ['x', 'X'], ['telegram', 'Telegram'], ['other', 'Other link']] as const) if (info[k]) details.push({ label, value: info[k] });
        warnings.push(`The pool is locked: nobody, you included, can withdraw its liquidity. Anyone can trade the token. Once it holds about ${fmt(virtual * (w.LAUNCH_GRAD_MULT as bigint))} ${q.code} of real liquidity it graduates to the STEQ DEX, where that liquidity stays locked forever and anyone can add more.`);
      } else if (req.action === 'buy' || req.action === 'sell') {
        const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
        if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
        launchSymbols.set(raw.token, raw.symbol);
        const qc = quoteCode(raw.quote);
        launchQuoteCodes.set(raw.token, qc);
        const bps = slippage(req.slippageBps);
        const units = w.parseUnits(req.amount, 7) as bigint;
        const feeBps = BigInt(raw.creatorFeeBps);
        const spam = launchSpam(raw.symbol, raw.name, network);
        if (spam) warnings.push(spam);
        if (req.action === 'buy') {
          capCheck(units, qc, await usdOf(qc));
          const qHave = await have(raw.quote);
          if (units > qHave) throw new Error(`your vault has ${fmt(qHave)} ${qc}`);
          const q = (await w.launchpadQuote(server, cfg, lp, 'buy', raw.token, units)) as bigint;
          // the buy that reaches the graduation line is cut there; the rest stays in the vault
          const used = raw.graduated ? units : ((await w.launchpadQuoteUsed(server, cfg, lp, raw.token, units)) as bigint);
          const minOut = (q * (10_000n - bps)) / 10_000n;
          const fee = (used * feeBps) / 10_000n;
          func = w.launchpadCalls.buy(lp, { vault, token: raw.token, amount: units, minOut });
          const expected = [{ contract: lp, fn: 'buy', args: [vault, raw.token, units, minOut], subs: [{ contract: raw.quote, fn: 'transfer', args: [vault, lp, used] }] }];
          if (used < units) {
            warnings.push(`This buy graduates ${raw.symbol} to the STEQ DEX. Only ${fmt(used)} ${qc} is needed to reach the line, so only that is spent; the other ${fmt(units - used)} ${qc} stays in your vault.`);
          }
          if (raw.graduated) details.push({ label: 'Where', value: `STEQ DEX ${raw.symbol}/${qc} pair (graduated)` });
          check = (calls) => matchesExpectedCalls(calls, expected);
          title = `Buy ${raw.symbol}`;
          summary = `Bought ${raw.symbol} with ${fmt(units)} ${qc}`;
          details.push(
            { label: 'You pay', value: `${fmt(used)} ${qc}` },
            { label: 'You receive (expected)', value: `${fmt(q)} ${raw.symbol}` },
            { label: 'Minimum', value: `${fmt(minOut)} ${raw.symbol} at ${(Number(bps) / 100).toFixed(2)}% slippage` },
            { label: 'Fees', value: `0.3% pool${feeBps > 0n ? ` + ${(Number(feeBps) / 100).toFixed(2)}% dev (${fmt(fee)} ${qc})` : ''}` },
          );
        } else {
          const tHave = ((await w.launchBalances(server, [raw.token], vault)) as Record<string, bigint>)[raw.token] ?? 0n;
          if (units > tHave) throw new Error(`your vault has ${fmt(tHave)} ${raw.symbol}`);
          const q = (await w.launchpadQuote(server, cfg, lp, 'sell', raw.token, units)) as bigint;
          const minOut = (q * (10_000n - bps)) / 10_000n;
          func = w.launchpadCalls.sell(lp, { vault, token: raw.token, amount: units, minOut });
          const expected = [{ contract: lp, fn: 'sell', args: [vault, raw.token, units, minOut], subs: [{ contract: raw.token, fn: 'transfer', args: [vault, lp, units] }] }];
          check = (calls) => matchesExpectedCalls(calls, expected);
          if (raw.graduated) details.push({ label: 'Where', value: `STEQ DEX ${raw.symbol}/${qc} pair (graduated)` });
          title = `Sell ${raw.symbol}`;
          summary = `Sold ${fmt(units)} ${raw.symbol}`;
          details.push(
            { label: 'You sell', value: `${fmt(units)} ${raw.symbol}` },
            { label: 'You receive (expected)', value: `${fmt(q)} ${qc}` },
            { label: 'Minimum', value: `${fmt(minOut)} ${qc} at ${(Number(bps) / 100).toFixed(2)}% slippage` },
            { label: 'Fees', value: `0.3% pool${feeBps > 0n ? ` + ${(Number(feeBps) / 100).toFixed(2)}% dev` : ''}` },
          );
        }
      } else if (req.action === 'send') {
        const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
        if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
        launchSymbols.set(raw.token, raw.symbol);
        const to = String(req.to ?? '').trim();
        if (!StrKey.isValidEd25519PublicKey(to) && !StrKey.isValidContract(to)) throw new Error('not a valid Stellar address (G... or C...)');
        if (to === vault) throw new Error('that is your own vault');
        if (to === lp) throw new Error('to sell, use Sell: tokens sent to the launchpad contract are lost');
        if (StrKey.isValidContract(to)) {
          const warning = (await checkContract(server, network, to, knownContracts(network, cfg))) as string | null;
          if (warning) warnings.push(warning);
        } else if (to !== courier.publicKey()) await notToAnExchange(network, server, cfg, to, 'launchpad tokens');
        const units = w.parseUnits(req.amount, 7) as bigint;
        const have = ((await w.launchBalances(server, [raw.token], vault)) as Record<string, bigint>)[raw.token] ?? 0n;
        if (units > have) throw new Error(`your vault has ${fmt(have)} ${raw.symbol}`);
        func = w.launchTokenTransferCall(raw.token, { vault, to, units });
        const expected = [{ contract: raw.token, fn: 'transfer', args: [vault, to, units] }];
        check = (calls) => matchesExpectedCalls(calls, expected);
        title = `Send ${raw.symbol}`;
        summary = `Sent ${fmt(units)} ${raw.symbol} to ${to}`;
        details.push({ label: 'Amount', value: `${fmt(units)} ${raw.symbol}` }, { label: 'To', value: to }, { label: 'Token contract', value: raw.token });
        const meta2 = await getMeta();
        const contact = meta2.contacts.find((c) => c.address === to);
        if (contact) details.push({ label: 'Contact', value: contact.name });
        if (to === courier.publicKey()) warnings.push('This is your courier: its tokens are not protected by ML-DSA-87.');
        else if (!contact && !meta2.sentTo[network].includes(to)) warnings.push('You have never sent to this address. Check the first and last characters.');
        const cache = await readIncoming(network, vault);
        const twin = knownAddresses(meta2, network, cache, [vault, courier.publicKey()]).find((k) => lookalike(k, to));
        if (twin) warnings.unshift(`Danger: this address starts and ends like ${short(twin)}, an address you used before, but it is a different address. This is how address-poisoning scams work.`);
      } else if (req.action === 'claim') {
        const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
        if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
        // before a redirect only the dev claims; after it anyone may (the money only goes to the chosen wallet)
        if (!raw.feeTo && raw.creator !== vault) throw new Error('only the dev of this token can claim its dev fees');
        const owed = unclaimedOf(raw);
        if (owed <= 0n) throw new Error('there are no dev fees to claim yet');
        launchSymbols.set(raw.token, raw.symbol);
        launchQuoteCodes.set(raw.token, quoteCode(raw.quote));
        func = w.launchpadCalls.claim(lp, { token: raw.token });
        // after a redirect nobody signs: the contract pays only the chosen wallet
        const expected = raw.feeTo ? [] : [{ contract: lp, fn: 'claim', args: [raw.token] }];
        check = (calls) => matchesExpectedCalls(calls, expected);
        title = `Claim ${raw.symbol} dev fees`;
        const cq = quoteCode(raw.quote);
        const toMe = !raw.feeTo || raw.feeTo === vault;
        summary = toMe ? `Claimed ${fmt(owed)} ${cq} of ${raw.symbol} dev fees` : `Claimed ${fmt(owed)} ${cq} of ${raw.symbol} dev fees to ${short(raw.feeTo!)}`;
        details.push(
          toMe ? { label: 'You receive', value: `${fmt(owed)} ${cq}, into your vault` } : { label: 'Paid to', value: `${fmt(owed)} ${cq} to ${raw.feeTo} (the fees were redirected there for good)` },
          { label: 'Claimed before', value: `${fmt(raw.devFeesClaimed + (raw.pair?.devFeesClaimed ?? 0n))} ${cq}` },
        );
        if (raw.feeTo) details.push({ label: 'Signature', value: 'none needed: the launchpad can only pay the chosen wallet. Your courier pays the network fee.' });
        if (raw.graduated) details.push({ label: 'Includes', value: `the STEQ DEX ${raw.symbol}/${cq} pair's dev fees` });
      } else if (req.action === 'redirectFees') {
        const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
        if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
        if (raw.creator !== vault) throw new Error('only the dev of this token can redirect its dev fees');
        if (raw.feeTo) throw new Error(`the dev fees of ${raw.symbol} already go to ${short(raw.feeTo)}; that can only be set once`);
        const to = String(req.to ?? '').trim();
        if (!StrKey.isValidEd25519PublicKey(to) && !StrKey.isValidContract(to)) throw new Error('enter a Stellar address: G... or C...');
        if (to === lp || to === vault || to === raw.token) throw new Error('choose another wallet: not the launchpad, the token or your own vault');
        const cq = quoteCode(raw.quote);
        // the wallet must be able to receive the quote asset, or every future claim would fail
        const cannot = (await w.canReceive(server, cfg, raw.quote, to)) as string | null;
        if (cannot) throw new Error(`${short(to)} cannot receive ${cq}: ${cannot}`);
        if (StrKey.isValidContract(to)) {
          const warning = (await checkContract(server, network, to, knownContracts(network, cfg))) as string | null;
          if (warning) warnings.push(warning);
        }
        launchSymbols.set(raw.token, raw.symbol);
        launchQuoteCodes.set(raw.token, cq);
        func = w.launchpadCalls.redirectFees(lp, { token: raw.token, to });
        const expected = [{ contract: lp, fn: 'redirect_fees', args: [raw.token, to] }];
        check = (calls) => matchesExpectedCalls(calls, expected);
        title = `Redirect ${raw.symbol} dev fees`;
        summary = `${raw.symbol} dev fees now go to ${short(to)}, for good`;
        details.push(
          { label: 'Dev fees go to', value: to },
          { label: 'Includes', value: `the ${fmt(unclaimedOf(raw))} ${cq} not claimed yet, and every fee from now on (curve and STEQ DEX)` },
          { label: 'You stay', value: `the dev of ${raw.symbol}` },
        );
        warnings.push(`This is permanent: it can be done only once and never changed back, not even to your own vault. Check the address carefully.`);
      } else if (req.action === 'addLiquidity' || req.action === 'removeLiquidity') {
        const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
        if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
        if (!raw.graduated || !raw.pair) throw new Error(`${raw.symbol} has not graduated to the STEQ DEX yet: liquidity opens at graduation`);
        launchSymbols.set(raw.token, raw.symbol);
        const qc = quoteCode(raw.quote);
        launchQuoteCodes.set(raw.token, qc);
        const pr = raw.pair;
        const bps = slippage(req.slippageBps);
        if (req.action === 'addLiquidity') {
          const maxToken = w.parseUnits(req.amount, 7) as bigint;
          if (maxToken <= 0n) throw new Error('enter how many tokens to add');
          const tHave = ((await w.launchBalances(server, [raw.token], vault)) as Record<string, bigint>)[raw.token] ?? 0n;
          if (maxToken > tHave) throw new Error(`your vault has ${fmt(tHave)} ${raw.symbol}`);
          // the quote it needs at the pair's ratio now, with room for the price to move by the slippage
          const needed = (w.launchAddLiquidity(pr, maxToken, 2n ** 120n) as { quote: bigint }).quote;
          const qHave = await have(raw.quote);
          const maxQuote = (needed * (10_000n + bps)) / 10_000n;
          if (needed > qHave) throw new Error(`adding ${fmt(maxToken)} ${raw.symbol} needs about ${fmt(needed)} ${qc}; your vault has ${fmt(qHave)} ${qc}`);
          const cappedMax = maxQuote > qHave ? qHave : maxQuote;
          const plan = w.launchAddLiquidity(pr, maxToken, cappedMax) as { token: bigint; quote: bigint; shares: bigint };
          if (plan.shares <= 0n) throw new Error('that is too little to add');
          const minShares = (plan.shares * (10_000n - bps)) / 10_000n;
          capCheck(plan.quote * 2n, qc, await usdOf(qc));
          func = w.launchpadCalls.addLiquidity(lp, { vault, token: raw.token, quote: raw.quote, maxToken, maxQuote: cappedMax, minShares });
          check = (calls) => {
            if (calls.length !== 1) return false;
            const c = calls[0];
            if (c.contract !== lp || c.fn !== 'add_liquidity' || c.args.length !== 6) return false;
            if (String(c.args[0]) !== vault || String(c.args[1]) !== raw.token || String(c.args[2]) !== raw.quote) return false;
            if (BigInt(c.args[3] as bigint) !== maxToken || BigInt(c.args[4] as bigint) !== cappedMax || BigInt(c.args[5] as bigint) !== minShares) return false;
            if (c.subs.length !== 2) return false;
            // exactly two payments from the vault to the launchpad, within the limits signed above
            const [a, b] = c.subs;
            const ok = (s: Decoded, contract: string, max: bigint) =>
              s.contract === contract && s.fn === 'transfer' && s.subs.length === 0 && String(s.args[0]) === vault && String(s.args[1]) === lp && BigInt(s.args[2] as bigint) > 0n && BigInt(s.args[2] as bigint) <= max;
            return ok(a, raw.token, maxToken) && ok(b, raw.quote, cappedMax);
          };
          title = `Add liquidity: ${raw.symbol}/${qc}`;
          summary = `Added ${fmt(plan.token)} ${raw.symbol} + ${fmt(plan.quote)} ${qc} to the STEQ DEX`;
          details.push(
            { label: 'You add', value: `${fmt(plan.token)} ${raw.symbol} + about ${fmt(plan.quote)} ${qc} (at most ${fmt(cappedMax)})` },
            { label: 'Your new share', value: `${((Number(plan.shares) / Number(pr.shares + plan.shares)) * 100).toPrecision(3)}% of the pair` },
            { label: 'You earn', value: 'your share of the 0.3% pool fee on every trade, kept in the pair' },
          );
          warnings.push('You can take your own share out at any time. The price can move while you are in the pair, so what you take out can differ from what you put in.');
        } else {
          const myShares = (await w.launchpadShare(server, cfg, lp, raw.token, raw.quote, vault)) as bigint;
          if (myShares <= 0n) throw new Error('you have no liquidity in this pair');
          const pct = Number(req.percent);
          if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw new Error('choose how much to take out: 1% to 100%');
          const shares = pct === 100 ? myShares : (myShares * BigInt(pct)) / 100n;
          if (shares <= 0n) throw new Error('that is too little to take out');
          const out = w.launchRemoveLiquidity(pr, shares) as { token: bigint; quote: bigint };
          const minToken = (out.token * (10_000n - bps)) / 10_000n;
          const minQuote = (out.quote * (10_000n - bps)) / 10_000n;
          func = w.launchpadCalls.removeLiquidity(lp, { vault, token: raw.token, quote: raw.quote, shares, minToken, minQuote });
          const expected = [{ contract: lp, fn: 'remove_liquidity', args: [vault, raw.token, raw.quote, shares, minToken, minQuote] }];
          check = (calls) => matchesExpectedCalls(calls, expected);
          title = `Remove liquidity: ${raw.symbol}/${qc}`;
          summary = `Took ${fmt(out.token)} ${raw.symbol} + ${fmt(out.quote)} ${qc} out of the STEQ DEX`;
          details.push(
            { label: 'You take out', value: `${pct}% of your share` },
            { label: 'You receive (about)', value: `${fmt(out.token)} ${raw.symbol} + ${fmt(out.quote)} ${qc}` },
            { label: 'Minimum', value: `${fmt(minToken)} ${raw.symbol} + ${fmt(minQuote)} ${qc} at ${(Number(bps) / 100).toFixed(2)}% slippage` },
          );
        }
      } else if (req.action === 'logo') {
        const raw = (await w.launchpadPool(server, cfg, lp, req.token)) as RawPool | null;
        if (!raw) throw new Error('this token was not launched on the STEQ launchpad');
        if (raw.creator !== vault) throw new Error('only the dev can set the logo');
        if ((await logosOf(network, server, [raw.token], true))[raw.token]) throw new Error('this token already has its logo; it can never be replaced');
        const bytes = base64ToBytes(checkLogo(req.logo));
        func = w.launchLogoCall(lp, raw.token, bytes);
        check = (calls) => calls.length === 1 && calls[0].contract === lp && calls[0].fn === 'set_logo' && calls[0].subs.length === 0 && String(calls[0].args[0]) === raw.token && sameBytes(calls[0].args[1], bytes);
        title = `Logo for ${raw.symbol}`;
        summary = `Set the ${raw.symbol} logo`;
        details.push({ label: 'Image', value: `${(bytes.length / 1024).toFixed(1)} KB, stored on chain` });
        warnings.push('The logo can be written once. It can never be changed or replaced, by you or anyone.');
      } else {
        throw new Error('unknown launchpad action');
      }
      const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
      if (!check(prep.calls as Decoded[])) throw new Error('the launchpad call asked your vault to authorize something other than this trade. STEQ refused to sign it.');
      const id = crypto.randomUUID();
      pending.set(id, { kind: 'launch', summary, ttlMs: ['buy', 'sell', 'addLiquidity', 'removeLiquidity'].includes(req.action) ? SWAP_TTL_MS : SEND_TTL_MS, network, vault, to: lp, code: 'XLM', amount: '0', hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, createdAt: Date.now(), maxFee: prep.feeStroops as bigint });
      const lines = prettyCalls(prep.calls as Decoded[], assets, vault, null, courier.publicKey());
      if (network === 'mainnet') warnings.push('Launchpad tokens are not checked by anyone: they can lose all their value. Only use small amounts.');
      return { id, title, details, calls: lines, feeXlm: fmt(prep.feeStroops as bigint), warnings: await withFeeWarning(warnings, prep.feeStroops as bigint, network) };
    }

    case 'confirmLaunch': {
      const p = await confirmed(req.id, 'launch');
      return (await sendConfirmed(me, req, p, { to: /^Sent .* to ([GC][A-Z2-7]{55})$/.exec(p.summary)?.[1] })).hash;
    }

    case 'defi': {
      const ctx = await defiContext(true);
      return keepSeen('defi', ctx.network, ctx.vault, await defiPage(ctx));
    }

    case 'defiMine':
      return defiPage(await defiContext(true), true);

    case 'defiDays':
      return defiDays(await defiContext(true), req.pool);

    case 'defiHistory':
      return defiHistory(await defiContext(true), req.pool, req.days);

    case 'defiDepth':
      return defiDepth(await defiContext(true), req.pool);

    case 'seen': {
      const { network } = await getMeta();
      const key = seenKey(req.page, network, await vaultAddress(network));
      return (await chrome.storage.session.get(key))[key] ?? null;
    }

    case 'prepareDefi': {
      const ctx = await defiContext();
      const { courier } = await keysFor(ctx.network);
      await pastLedger(ctx.server, defiLedger[ctx.network]);
      const plan = await planDefi(ctx, req, 'slippageBps' in req ? Number(slippage(req.slippageBps)) : 0);
      const prep = await w.prepareDappCall(ctx.server, ctx.cfg, { courierPub: courier.publicKey(), vault: ctx.vault, func: plan.func, errors: AQUARIUS_ERRORS });
      const calls = prep.calls as Decoded[];
      if (!plan.isExactly(calls)) throw new Error('the pool asked your vault to authorize something other than this. STEQ refused to sign it.');
      const id = crypto.randomUUID();
      pending.set(id, { kind: 'defi', summary: plan.title, ttlMs: SEND_TTL_MS, network: ctx.network, vault: ctx.vault, to: plan.ref.pool, code: '', amount: '0', hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, createdAt: Date.now(), maxFee: prep.feeStroops as bigint, defi: plan });
      return {
        id,
        title: plan.title,
        details: plan.details,
        calls: prettyCalls(calls, w.knownAssets(ctx.cfg) as { code: string; sac: string; decimals: number }[], ctx.vault, null, courier.publicKey(), undefined, { pool: plan.ref.pool, line: plan.line }),
        feeXlm: fmt(prep.feeStroops as bigint),
        warnings: await withFeeWarning(plan.warnings, prep.feeStroops as bigint, ctx.network, plan.first),
      };
    }

    case 'confirmDefi': {
      const p = await confirmed(req.id, 'defi');
      const { server } = await net(p.network);
      await pastLedger(server, defiLedger[p.network]);
      const { hash, result, summary } = await sendConfirmed(me, req, p, { kind: 'defi' }, (sent) => {
        try {
          return p.defi!.summary(scValToNative(sent.result.returnValue as xdr.ScVal)); // what the pool really took or paid
        } catch {
          return p.summary; // it went through all the same
        }
      });
      defiLedger[p.network] = Number(result.ledger);
      await rememberPool(p, p.defi!.ref);
      return { hash, summary };
    }

    case 'nftTokenUri': {
      const meta = await getMeta();
      const key = `${meta.network}:${req.contract}:${req.tokenId}`;
      if (!uriCache.has(key)) {
        const { reader: server, cfg } = await net(meta.network);
        const v = await w.readCall(server, cfg, req.contract, 'token_uri', [xdr.ScVal.scvU32(Number(req.tokenId))]).catch(() => undefined);
        if (typeof v === 'string') uriCache.set(key, v);
        return typeof v === 'string' ? v : null;
      }
      return uriCache.get(key)!;
    }

    case 'prepareMarket': {
      const meta = await getMeta();
      const network = meta.network;
      const market = (w.MARKETPLACE as Record<string, string | null>)[network];
      if (!market) throw new Error('the marketplace is not deployed on this network yet');
      const { courier } = await keysFor(network);
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      const known = knownCollections(network);
      const warnings: string[] = [];
      const details: { label: string; value: string }[] = [];
      let func: unknown;
      let title: string;
      let summary: string;
      let expected: unknown[] = [];
      const findListing = async (id: string) => {
        const l = (await w.marketListing(server, cfg, market, String(id))) as RawListing | null;
        if (!l) throw new Error('this listing is no longer active (sold or cancelled)');
        return l;
      };
      if (req.action === 'list') {
        const tokenId = Number(req.tokenId);
        if (!Number.isInteger(tokenId) || tokenId < 0) throw new Error('invalid token id');
        const pay = assets.find((a) => a.code === req.payCode && (a.code === 'XLM' || a.code === 'USDC'));
        if (!pay) throw new Error('choose XLM or USDC');
        const units = w.parseUnits(req.price, pay.decimals) as bigint;
        const holder = await w.readCall(server, cfg, req.contract, 'owner_of', [xdr.ScVal.scvU32(tokenId)]).catch(() => undefined);
        if (String(holder) !== vault) throw new Error('this NFT is not in your vault');
        const info = await collectionInfo(server, cfg, network, req.contract);
        const label = `${info?.name ?? String(req.name ?? 'NFT').slice(0, 60)} #${tokenId}`;
        func = w.marketCalls.list(market, { vault, nft: req.contract, tokenId, payToken: pay.sac, price: units });
        expected = [{ contract: market, fn: 'list', args: [vault, req.contract, tokenId, pay.sac, units], subs: [{ contract: req.contract, fn: 'transfer', args: [vault, market, tokenId], optional: true }] }];
        title = `List ${label}`;
        summary = `Listed ${label} for ${fmt(units, pay.decimals)} ${pay.code}`;
        details.push({ label: 'Price', value: `${fmt(units, pay.decimals)} ${pay.code}` }, { label: 'You receive when it sells', value: `${fmt(units, pay.decimals)} ${pay.code} (no marketplace fee)` });
        warnings.push('Your NFT moves into the marketplace contract until it sells or you cancel. Anyone who pays this price gets it.');
      } else if (req.action === 'buy') {
        const l = await findListing(req.id);
        if (l.seller === vault) throw new Error('this is your own listing');
        const pay = assets.find((a) => a.sac === l.payToken);
        if (!pay) throw new Error('this listing is priced in a token STEQ does not know');
        const have = (await w.tokenBalance(server, cfg, pay.sac, vault)) as bigint;
        if (have < l.price) throw new Error(`your vault has ${fmt(have, pay.decimals)} ${pay.code}; this NFT costs ${fmt(l.price, pay.decimals)} ${pay.code}`);
        const info = await collectionInfo(server, cfg, network, l.nft);
        const label = `${info?.name ?? short(l.nft)} #${l.tokenId}`;
        func = w.marketCalls.buy(market, { vault, id: l.id, payToken: l.payToken, price: l.price });
        expected = [{ contract: market, fn: 'buy', args: [vault, l.id, l.payToken, l.price], subs: [{ contract: l.payToken, fn: 'transfer', args: [vault, l.seller, l.price] }] }];
        title = `Buy ${label}`;
        summary = `Bought ${label} for ${fmt(l.price, pay.decimals)} ${pay.code}`;
        details.push({ label: 'You pay', value: `${fmt(l.price, pay.decimals)} ${pay.code}` }, { label: 'Seller', value: l.seller }, { label: 'Collection contract', value: l.nft });
        if (!known.has(l.nft)) warnings.push('STEQ does not know this collection. Anyone can create an NFT contract with any name: check the collection contract before you buy.');
      } else if (req.action === 'cancel' || req.action === 'setPrice') {
        const l = await findListing(req.id);
        if (l.seller !== vault) throw new Error('only the seller can change this listing');
        const pay = assets.find((a) => a.sac === l.payToken);
        const info = await collectionInfo(server, cfg, network, l.nft);
        const label = `${info?.name ?? short(l.nft)} #${l.tokenId}`;
        if (req.action === 'cancel') {
          func = w.marketCalls.cancel(market, { id: l.id });
          expected = [{ contract: market, fn: 'cancel', args: [l.id] }];
          title = `Cancel listing: ${label}`;
          summary = `Cancelled the listing of ${label}`;
          details.push({ label: 'The NFT returns to', value: 'your vault' });
        } else {
          const units = w.parseUnits(req.price, pay?.decimals ?? 7) as bigint;
          func = w.marketCalls.setPrice(market, { id: l.id, price: units });
          expected = [{ contract: market, fn: 'set_price', args: [l.id, units] }];
          title = `Change price: ${label}`;
          summary = `Repriced ${label} to ${fmt(units, pay?.decimals ?? 7)} ${pay?.code ?? ''}`;
          details.push({ label: 'Old price', value: `${fmt(l.price, pay?.decimals ?? 7)} ${pay?.code ?? ''}` }, { label: 'New price', value: `${fmt(units, pay?.decimals ?? 7)} ${pay?.code ?? ''}` });
        }
      } else {
        throw new Error('unknown marketplace action');
      }
      const prep = await w.prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
      if (!matchesExpectedCalls(prep.calls, expected)) {
        throw new Error('this NFT contract asked your vault to authorize more than the marketplace call itself (for example an extra transfer). STEQ refused to sign it.');
      }
      const id = crypto.randomUUID();
      pending.set(id, { kind: 'market', summary, ttlMs: SEND_TTL_MS, network, vault, to: market, code: 'NFT', amount: '1', hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr, createdAt: Date.now(), maxFee: prep.feeStroops as bigint });
      return { id, title, details, calls: prettyCalls(prep.calls as Decoded[], assets, vault, null, courier.publicKey()), feeXlm: fmt(prep.feeStroops as bigint), warnings: await withFeeWarning(warnings, prep.feeStroops as bigint, network) };
    }

    case 'confirmMarket': {
      return (await sendConfirmed(me, req, await confirmed(req.id, 'market'))).hash;
    }

    case 'confirmNftSend': {
      const p = await confirmed(req.id, 'nft');
      return (await sendConfirmed(me, req, p, { to: p.to })).hash;
    }

    case 'txFee': {
      // what the network actually charged for a transaction this wallet sent
      const charged = chargedFee(req.hash);
      if (charged !== null) return fmt(charged);
      const meta = await getMeta();
      return meta.history[meta.network].find((h) => h.hash === req.hash)?.fee ?? null;
    }

    case 'listContacts': {
      return (await getMeta()).contacts;
    }

    case 'saveContact': {
      const meta = await getMeta();
      const name = req.name.trim().replace(/\s+/g, ' ');
      const address = req.address.trim();
      if (!name || name.length > 32) throw new Error('give the contact a name of up to 32 characters');
      const kind = (readRecipient(address) as { kind: string } | null)?.kind;
      if (!kind) throw new Error('not a valid Stellar address (G..., C... or M...)');
      const memo = kind === 'account' ? (readMemo(req.memo, req.memoType) as Memo | null) : null;
      const others = meta.contacts.filter((c) => c.id !== req.id);
      const same = others.find((c) => c.address === address);
      if (same) throw new Error(`this address is already saved as "${same.name}"`);
      const twin = others.find((c) => lookalike(c.address, address));
      if (twin)
        throw new Error(
          `this address starts and ends like your contact "${twin.name}" but is a different address. That is how address-poisoning scams work, so it was not saved.`,
        );
      const contact: Contact = { id: req.id ?? crypto.randomUUID(), name, address, ...(memo ? { memo: memo.value, memoType: memo.type } : {}) };
      const contacts = req.id ? meta.contacts.map((c) => (c.id === req.id ? contact : c)) : [...meta.contacts, contact];
      if (req.id && !meta.contacts.some((c) => c.id === req.id)) throw new Error('unknown contact');
      await setMeta({ contacts });
      return contact;
    }

    case 'removeContact': {
      const meta = await getMeta();
      await setMeta({ contacts: meta.contacts.filter((c) => c.id !== req.id) });
      return true;
    }

    case 'changePassword': {
      // Every seed is opened with the old password, sealed with the new one and checked, and only then
      // written, all in one go: if anything fails, nothing changes.
      const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
      const phrase = await checkPassword(keystore, req.password);
      if (req.next.length < MIN_PASSWORD_LENGTH) throw new Error(`use at least ${MIN_PASSWORD_LENGTH} characters`);
      if (req.next === req.password) throw new Error('that is the password you have now');
      const reseal = async (words: string) => {
        const box = await seal(words, req.next);
        if ((await open(box, req.next)) !== words) throw new Error('the new password could not be set, nothing was changed');
        return box;
      };
      const extras: Record<string, unknown> = {};
      for (const [id, box] of Object.entries((extraKeystores ?? {}) as Record<string, unknown>)) extras[id] = await reseal((await open(box, req.password)) as string);
      const next = await reseal(phrase);
      const check = await chrome.storage.local.get('extraKeystores');
      if (Object.keys((check.extraKeystores ?? {}) as object).join() !== Object.keys(extras).join()) throw new Error('your accounts changed in the meantime, nothing was changed; try again');
      const write: Record<string, unknown> = extraKeystores ? { keystore: next, extraKeystores: extras } : { keystore: next };
      await chrome.storage.local.set(write);
      return true;
    }

    case 'resetWallet': {
      const { keystore } = await chrome.storage.local.get('keystore');
      await checkPassword(keystore, req.password);
      await lock();
      await chrome.storage.local.clear();
      return true;
    }
  }
}

const NEEDS_UNLOCK = new Set<Request['type']>([
  'quoteSwap',
  'confirmSwap',
  'overview',
  'fundTestnet',
  'createVault',
  'prepareSend',
  'confirmSend',
  'waitingPayment',
  'finishPayment',
  'takeBackPayment',
  'otherTokens',
  'addToken',
  'hideToken',
  'permissions',
  'prepareRevoke',
  'confirmRevoke',
  'changePassword',
  'sweep',
  'addTrustline',
  'rotateCourier',
  'otherCouriers',
  'useCourier',
  'collectCourier',
  'depositLimits',
  'courierLaunchTokens',
  'courierUnlisted',
  'depositLaunch',
  'courierNfts',
  'moveCourierNft',
  'deposit',
  'listAccounts',
  'scanIncoming',
  'selectAccount',
  'addAccount',
  'importAccount',
  'renameAccount',
  'removeAccount',
  'rotationSeen',
  'fundFromAccount',
  'revealSeed',
  'listContacts',
  'saveContact',
  'removeContact',
  'dappPrepare',
  'dappDecide',
  'nfts',
  'addNftCollection',
  'mintDemoNft',
  'prepareNftSend',
  'confirmNftSend',
  'defi',
  'defiMine',
  'defiDays',
  'defiHistory',
  'defiDepth',
  'seen',
  'prepareDefi',
  'confirmDefi',
]);

chrome.runtime.onMessage.addListener((req: Request | { type: 'dapp'; method: string; params: Record<string, unknown>; input?: number }, sender, sendResponse: (r: Reply & { code?: number }) => void) => {
  // Web pages, through our content script: only the dApp methods, with the
  // origin Chrome reports for the tab (never one the page claims).
  if (req.type === 'dapp') {
    const origin = sender.origin;
    if (sender.id !== chrome.runtime.id || !sender.tab || !origin || !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$)/.test(origin)) {
      sendResponse({ ok: false, error: 'forbidden', code: -3 });
      return false;
    }
    handleDapp(origin, String(req.method), (req.params ?? {}) as Record<string, unknown>, Number(req.input) || 1)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((e: unknown) => sendResponse({ ok: false, error: errorText(e), code: e instanceof DappError ? e.code : -1 }));
    return true;
  }
  // Only this extension's own pages may talk to the wallet.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  (async () => {
    if (NEEDS_UNLOCK.has(req.type) && !(await isUnlocked())) throw new Error('wallet is locked');
    const data = await handle(req);
    // Automatic refreshes (marked passive by the UI) must not keep the wallet unlocked.
    if (!(req as { passive?: boolean }).passive) await touch();
    return data;
  })()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e: unknown) =>
      sendResponse(
        e instanceof FeeTooHighError
          ? { ok: false, error: e.message, feeUp: { fee: e.fee.toString(), limit: e.limit.toString() } }
          : e instanceof PasswordNeededError
            ? { ok: false, error: e.message, needPassword: true }
            : { ok: false, error: errorText(e), ...(e instanceof HintError ? { detail: e.detail } : {}) },
      ),
    );
  return true;
});
