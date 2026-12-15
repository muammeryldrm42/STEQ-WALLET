// STEQ background service worker.
//
// The only place that ever holds key material. UI pages send requests
// (see lib/messages.ts) and get results back; signing happens here.
//
// Storage:
//   chrome.storage.local    encrypted seed (Argon2id + AES-GCM), public settings
//   chrome.storage.session  the seed phrase while unlocked (memory only, never on disk)

// @ts-expect-error JS module without types
import { generateMnemonic, isValidMnemonic, normalizeMnemonic, seedFromMnemonic, courierKeypair, vaultKeys } from '../../../core/keys.mjs';
// @ts-expect-error JS module without types
import { seal, open, MIN_PASSWORD_LENGTH } from '../../../core/crypto-box.mjs';
// @ts-expect-error JS module without types
import { connect, friendbot, networkConfig } from '../../../core/network.mjs';
// @ts-expect-error JS module without types
import * as w from '../../../core/wallet.mjs';
import type { HistoryItem, NetworkName, Overview, Reply, Request, SendPreview, SwapPreview, WalletState } from '../lib/messages';
import { COURIER_MIN_XLM, FACTORY } from '../lib/config';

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

const PRIMARY = 'primary';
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
  return m;
}

function activeAccount(meta: Meta): Account {
  return meta.accounts.find((a) => a.id === meta.activeAccount) ?? meta.accounts[0];
}

/** The account list with the active account's live values filled in. */
function accountsSynced(meta: Meta): Account[] {
  return meta.accounts.map((a) => (a.id === meta.activeAccount ? { ...a, courierIndex: meta.courierIndex, vault: meta.vault, history: meta.history } : a));
}

async function setMeta(patch: Partial<Meta>): Promise<Meta> {
  const meta = { ...(await getMeta()), ...patch };
  await chrome.storage.local.set({ meta });
  return meta;
}

async function hasWallet(): Promise<boolean> {
  const { keystore } = await chrome.storage.local.get('keystore');
  return Boolean(keystore);
}

// The unlocked phrase lives in session storage (RAM only) so the service
// worker can restart without forcing a new unlock. A cached copy of the
// derived seed is kept in this worker's memory.
const cachedSeeds = new Map<string, Uint8Array>();

async function unlockedPhrase(): Promise<string | null> {
  const { phrase } = await chrome.storage.session.get('phrase');
  return phrase ?? null;
}

async function phraseFor(seedId: string): Promise<string> {
  if (seedId === PRIMARY) {
    const phrase = await unlockedPhrase();
    if (!phrase) throw new Error('wallet is locked');
    return phrase;
  }
  const { phrases } = await chrome.storage.session.get('phrases');
  const phrase = (phrases as Record<string, string> | undefined)?.[seedId];
  if (!phrase) throw new Error('wallet is locked');
  return phrase;
}

async function seedFor(seedId: string): Promise<Uint8Array> {
  const hit = cachedSeeds.get(seedId);
  if (hit) return hit;
  const s = seedFromMnemonic(await phraseFor(seedId)) as Uint8Array;
  cachedSeeds.set(seedId, s);
  return s;
}

/** Seed of the active account. */
async function seed(): Promise<Uint8Array> {
  return seedFor(activeAccount(await getMeta()).seedId);
}

/** Courier key number i of the active account. */
async function courierAt(i: number) {
  const acct = activeAccount(await getMeta());
  return courierKeypair(await seedFor(acct.seedId), acct.index * COURIER_STRIDE + i);
}

/** Decrypts imported seeds into session storage after the main password check. */
async function unlockExtras(password: string) {
  const { extraKeystores } = await chrome.storage.local.get('extraKeystores');
  const phrases: Record<string, string> = {};
  for (const [id, box] of Object.entries((extraKeystores ?? {}) as Record<string, unknown>)) {
    phrases[id] = await open(box, password);
  }
  await chrome.storage.session.set({ phrases });
}

async function lock() {
  cachedSeeds.clear();
  pending.clear();
  await chrome.storage.session.clear();
  await chrome.alarms.clear('autolock');
}

async function touch() {
  const meta = await getMeta();
  if (await unlockedPhrase()) {
    await chrome.alarms.create('autolock', { delayInMinutes: meta.autoLockMin });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'autolock') void lock();
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
});
chrome.runtime.onStartup.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

// ---------- keys ----------

async function keysFor(network: NetworkName) {
  const meta = await getMeta();
  const acct = activeAccount(meta);
  const s = await seedFor(acct.seedId);
  const courier = courierKeypair(s, acct.index * COURIER_STRIDE + meta.courierIndex[network]);
  const vk = vaultKeys(s, acct.index) as { publicKey: Uint8Array; secretKey: Uint8Array };
  return { meta, courier, vk };
}

async function net(network: NetworkName) {
  return connect(network) as Promise<{ server: unknown; cfg: { name: string; explorer: string; passphrase: string } }>;
}

async function vaultAddress(network: NetworkName): Promise<string> {
  const { meta, vk } = await keysFor(network);
  if (meta.vault[network]) return meta.vault[network]!;
  const factory = FACTORY[network];
  if (!factory) throw new Error(`STEQ is not deployed on ${network} yet`);
  const { server, cfg } = await net(network);
  const addr = (await w.vaultAddressOf(server, cfg, factory, vk.publicKey)) as string | undefined;
  if (!addr) throw new Error('could not compute the vault address');
  await setMeta({ vault: { ...meta.vault, [network]: addr } });
  return addr;
}

async function pushHistory(network: NetworkName, item: HistoryItem) {
  const meta = await getMeta();
  const list = [item, ...meta.history[network]].slice(0, 200);
  await setMeta({ history: { ...meta.history, [network]: list } });
}

// ---------- incoming transfers ----------

interface Incoming {
  hash: string;
  at: number;
  from: string;
  to: string;
  code: string;
  amount: string;
}
interface IncomingCache {
  lastLedger: number;
  items: Incoming[];
}
const FIRST_SCAN_LEDGERS = 17_280; // about one day
const MAX_SCAN_LEDGERS = 34_560; // about two days per refresh, to keep public RPCs happy

const incomingKey = (network: NetworkName, vault: string) => `incoming:${network}:${vault}`;

async function readIncoming(network: NetworkName, vault: string): Promise<IncomingCache | null> {
  const key = incomingKey(network, vault);
  const got = await chrome.storage.local.get(key);
  return (got[key] as IncomingCache | undefined) ?? null;
}

/** Same first 4 and last 4 characters, different address: the address-poisoning trick. */
function lookalike(a: string, b: string) {
  return a !== b && a.slice(0, 4) === b.slice(0, 4) && a.slice(-4) === b.slice(-4);
}

/** Addresses this wallet has really dealt with on a network. */
function knownAddresses(meta: Meta, network: NetworkName, cache: IncomingCache | null, own: string[]) {
  const set = new Set<string>([...own, ...meta.sentTo[network]]);
  for (const it of cache?.items ?? []) if (Number(it.amount) >= 0.01) set.add(it.from);
  return [...set];
}

function incomingToHistory(items: Incoming[], vault: string, known: string[]): HistoryItem[] {
  return items.map((it) => {
    const twin = known.find((k) => lookalike(k, it.from));
    let warning: string | undefined;
    if (twin) warning = `This sender imitates ${short(twin)} but is a different address. Possible address poisoning: never copy addresses from your history.`;
    else if (Number(it.amount) < 0.01 && !known.includes(it.from)) warning = 'Tiny transfer from an unknown address, often spam or address poisoning.';
    return {
      at: it.at,
      kind: 'receive',
      hash: it.hash,
      summary: `Received ${it.amount} ${it.code} from ${it.from}`,
      ok: true,
      to: it.to === vault ? 'vault' : 'courier',
      warning,
    };
  });
}

// ---------- pending sends ----------

interface Pending {
  kind: 'send' | 'swap';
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
}
const pending = new Map<string, Pending>();
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const SEND_TTL_MS = 120_000;
const SWAP_TTL_MS = 30_000;
const MAX_SLIPPAGE_BPS = 500;

/** Human-readable lines for what the vault signs, decoded from the simulated invocation tree. */
function prettyCalls(decoded: Decoded[], assets: { code: string; sac: string; decimals: number }[], vault: string, router: string | null, courier?: string): string[] {
  let poolLabel: string | null = null;
  const name = (addr: string) => (addr === vault ? 'your vault' : addr === courier ? `your courier ${addr}` : poolLabel ? `${poolLabel} ${addr}` : addr);
  const tok = (sac: string) => assets.find((a) => a.sac === sac);
  const walk = (c: Decoded, depth: number): string[] => {
    const pad = '  '.repeat(depth);
    let line: string;
    const token = c.contract ? tok(c.contract) : undefined;
    if (token && c.fn === 'transfer' && c.args.length === 3) {
      line = `${pad}${token.code} token: transfer ${fmt(BigInt(c.args[2] as bigint), token.decimals)} ${token.code} from ${name(String(c.args[0]))} to ${name(String(c.args[1]))}`;
    } else if (router && c.contract === router && c.fn === 'swap_exact_tokens_for_tokens' && c.args.length === 5) {
      const path = c.args[2] as string[];
      const a = tok(path[0]);
      const b = tok(path[path.length - 1]);
      const hop = tok(path[1]);
      poolLabel = `the Soroswap ${a?.code ?? '?'}/${hop?.code ?? '?'} pool`;
      line = `${pad}Soroswap router: swap ${a ? fmt(BigInt(c.args[0] as bigint), a.decimals) : String(c.args[0])} ${a?.code ?? path[0]} for at least ${b ? fmt(BigInt(c.args[1] as bigint), b.decimals) : String(c.args[1])} ${b?.code ?? path[path.length - 1]}, paid to ${name(String(c.args[3]))}`;
    } else {
      line = `${pad}${c.contract ?? ''} ${c.fn}(${c.args.map((x) => (typeof x === 'object' ? JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) : String(x))).join(', ')})`;
    }
    return [line, ...c.subs.flatMap((s) => walk(s, depth + 1))];
  };
  return decoded.flatMap((c) => walk(c, 0));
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
  switch (req.type) {
    case 'state': {
      const meta = await getMeta();
      const unlocked = Boolean(await unlockedPhrase());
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
      };
      return state;
    }

    case 'newMnemonic':
      return generateMnemonic();

    case 'importWallet': {
      if (await hasWallet()) throw new Error('a wallet already exists in this browser');
      const phrase = normalizeMnemonic(req.mnemonic);
      if (!isValidMnemonic(phrase)) throw new Error('this is not a valid 24-word seed phrase');
      if (req.password.length < MIN_PASSWORD_LENGTH) throw new Error(`use at least ${MIN_PASSWORD_LENGTH} characters`);
      const keystore = await seal(phrase, req.password);
      await chrome.storage.local.set({ keystore });
      await setMeta({ ...DEFAULT_META });
      await chrome.storage.session.set({ phrase });
      cachedSeeds.clear();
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
        const phrase = await open(keystore, req.password);
        await setMeta({ failed: { count: 0, until: 0 } });
        await chrome.storage.session.set({ phrase });
        await unlockExtras(req.password);
        cachedSeeds.clear();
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
      const meta = await getMeta();
      const network = meta.network;
      const { courier } = await keysFor(network);
      const vault = await vaultAddress(network);
      const { server, cfg } = await net(network);
      const [deployed, courierUnits, vaultBalances, courierBalances, prices] = await Promise.all([
        w.vaultExists(server, cfg, vault),
        w.accountXlm(server, cfg, courier.publicKey()),
        w.balances(server, cfg, vault),
        w.balances(server, cfg, courier.publicKey()),
        w.usdPrices(server, cfg, (w.knownAssets(cfg) as { code: string }[]).map((a) => a.code)).catch(() => ({})),
      ]);
      const assets = (vaultBalances as { code: string; name: string; decimals: number; units: bigint }[]).map((b) => {
        const price = (prices as Record<string, { usd: number }>)[b.code]?.usd ?? null;
        const amount = fmt(b.units, b.decimals);
        return { code: b.code, name: b.name, decimals: b.decimals, amount, price, usd: price === null ? null : Number(amount) * price };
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
      const overview: Overview = {
        vault,
        deployed: Boolean(deployed),
        courier: courier.publicKey(),
        courierXlm: courierUnits === null ? null : fmt(courierUnits as bigint),
        courierFunded: courierCourierUnits >= (deployed ? keepUnits / 2n : minUnits),
        courierNeedsXlm: fmt(courierCourierUnits >= minUnits ? 0n : minUnits - courierCourierUnits),
        assets,
        courierAssets: (courierBalances as { code: string; units: bigint; decimals: number }[])
          .filter((b) => b.units > 0n)
          .map((b) => ({ code: b.code, amount: fmt(b.units, b.decimals) })),
        totalUsd: priced.length ? priced.reduce((s, a) => s + (a.usd ?? 0), 0) : null,
        totals,
        totalUsdAll: totals.some((x) => x.usd !== null) ? totals.reduce((s, x) => s + (x.usd ?? 0), 0) : null,
        pricesFrom: priced.length ? 'Reflector oracle' : null,
      };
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
      const { courier, vk } = await keysFor(network);
      const { server, cfg } = await net(network);
      const vault = await vaultAddress(network);
      if (await w.vaultExists(server, cfg, vault)) return vault;
      const { hash } = await w.deployVault(server, cfg, courier, factory, vk.publicKey);
      await pushHistory(network, { at: Date.now(), kind: 'deploy', hash, summary: 'Vault created', ok: true });
      return vault;
    }

    case 'prepareSend': {
      const meta = await getMeta();
      const network = meta.network;
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const vault = await vaultAddress(network);
      const to = req.to.trim();
      if (to === vault) throw new Error('that is your own vault');
      const asset = (w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[]).find((a) => a.code === req.code);
      if (!asset) throw new Error('unknown asset');
      const units = w.parseUnits(req.amount, asset.decimals) as bigint;
      const warnings = (await w.checkRecipient(server, cfg, req.code, to)) as string[];
      const prep = await w.prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault, sac: asset.sac, to, units });
      const id = crypto.randomUUID();
      pending.set(id, {
        kind: 'send',
        summary: `Sent ${fmt(units, asset.decimals)} ${req.code} to ${to}`,
        ttlMs: SEND_TTL_MS,
        network,
        vault,
        to,
        code: req.code,
        amount: fmt(units, asset.decimals),
        hostFnXdr: prep.hostFnXdr,
        authXdr: prep.authXdr,
        createdAt: Date.now(),
      });
      const assets = w.knownAssets(cfg) as { code: string; sac: string; decimals: number }[];
      const calls = prettyCalls(prep.calls as Decoded[], assets, vault, null, courier.publicKey());
      const toCourier = to === courier.publicKey();
      if (toCourier) pending.get(id)!.summary = `Moved ${fmt(units, asset.decimals)} ${req.code} from vault to courier`;
      const firstTime = !toCourier && !meta.sentTo[network].includes(to);
      if (firstTime) warnings.unshift('You have never sent to this address. Check the first and last characters.');
      {
        const cache = await readIncoming(network, vault);
        const twin = knownAddresses(meta, network, cache, [vault, courier.publicKey()]).find((k) => lookalike(k, to));
        if (twin)
          warnings.unshift(
            `Danger: this address starts and ends like ${short(twin)}, an address you used before, but it is a different address. This is how address-poisoning scams work. Copy the address from its real source, not from your history.`,
          );
      }
      const preview: SendPreview = {
        id,
        code: req.code,
        amount: fmt(units, asset.decimals),
        to,
        calls,
        feeXlm: fmt(prep.feeStroops as bigint),
        warnings,
        firstTime,
      };
      return preview;
    }

    case 'confirmSend': {
      const p = pending.get(req.id);
      pending.delete(req.id);
      if (!p || p.kind !== 'send' || Date.now() - p.createdAt > p.ttlMs) throw new Error('this preview expired, review the transfer again');
      const meta = await getMeta();
      if (meta.network !== p.network) throw new Error('the network changed, review the transfer again');
      const { courier, vk } = await keysFor(p.network);
      const { server, cfg } = await net(p.network);
      const { hash } = await w.sendPreparedVaultTx(server, cfg, {
        courier,
        vault: p.vault,
        mlDsaSecret: vk.secretKey,
        hostFnXdr: p.hostFnXdr,
        authXdr: p.authXdr,
      });
      const fresh = await getMeta();
      const sentTo = fresh.sentTo[p.network].includes(p.to) ? fresh.sentTo : { ...fresh.sentTo, [p.network]: [...fresh.sentTo[p.network], p.to] };
      await setMeta({ sentTo });
      await pushHistory(p.network, { at: Date.now(), kind: 'send', hash, summary: p.summary, ok: true });
      return hash;
    }

    case 'sweep': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const vault = await vaultAddress(meta.network);
      if (!(await w.vaultExists(server, cfg, vault))) throw new Error('create your vault first');
      const moved = (await w.sweepCourier(server, cfg, courier, vault)) as { code: string; units: bigint; hash: string }[];
      for (const m of moved) {
        await pushHistory(meta.network, { at: Date.now(), kind: 'sweep', hash: m.hash, summary: `Moved ${fmt(m.units)} ${m.code} from courier to vault`, ok: true });
      }
      return moved.map((m) => ({ code: m.code, amount: fmt(m.units), hash: m.hash }));
    }

    case 'depositLimits': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const limits = (await w.depositLimits(server, cfg, courier.publicKey())) as { code: string; decimals: number; held: bigint; max: bigint }[];
      return limits.map((l) => ({ code: l.code, held: fmt(l.held, l.decimals), max: fmt(l.max, l.decimals) }));
    }

    case 'deposit': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const vault = await vaultAddress(meta.network);
      if (!(await w.vaultExists(server, cfg, vault))) throw new Error('create your vault first');
      const asset = (w.knownAssets(cfg) as { code: string; decimals: number }[]).find((a) => a.code === req.code);
      if (!asset) throw new Error('unknown asset');
      const units = w.parseUnits(req.amount, asset.decimals) as bigint;
      const { hash } = (await w.depositToVault(server, cfg, courier, vault, req.code, units)) as { hash: string };
      await pushHistory(meta.network, { at: Date.now(), kind: 'sweep', hash, summary: `Moved ${fmt(units, asset.decimals)} ${req.code} from courier to vault`, ok: true });
      return { amount: fmt(units, asset.decimals), hash };
    }

    case 'addTrustline': {
      const meta = await getMeta();
      const { courier } = await keysFor(meta.network);
      const { server, cfg } = await net(meta.network);
      const { hash } = await w.addCourierTrustline(server, cfg, courier, 'USDC');
      await pushHistory(meta.network, { at: Date.now(), kind: 'trustline', hash, summary: 'Courier can now receive USDC', ok: true });
      return hash;
    }

    case 'rotateCourier': {
      const meta = await getMeta();
      const network = meta.network;
      const oldIndex = meta.courierIndex[network];
      const oldCourier = await courierAt(oldIndex);
      const newCourier = await courierAt(oldIndex + 1);
      const { server, cfg } = await net(network);
      // Never switch to a courier that cannot pay fees: that would leave the vault with no way to move.
      const newXlm = (await w.accountXlm(server, cfg, newCourier.publicKey())) as bigint | null;
      const spendable = (await w.spendableXlm(server, oldCourier.publicKey())) as bigint;
      if ((newXlm ?? 0n) < 15_000_000n && spendable < 20_000_000n) {
        throw new Error(`the courier has only ${fmt(spendable)} XLM to spare, too little to fund a new one. Send it at least 3 XLM first.`);
      }
      const moved = (await w.moveCourierXlm(server, cfg, oldCourier, newCourier.publicKey())) as { hash: string; units: bigint } | null;
      await setMeta({ courierIndex: { ...meta.courierIndex, [network]: oldIndex + 1 } });
      if (moved) {
        await pushHistory(network, { at: Date.now(), kind: 'courier', hash: moved.hash, summary: `Courier rotated, moved ${fmt(moved.units)} XLM`, ok: true });
      }
      return { courier: newCourier.publicKey(), moved: moved ? fmt(moved.units) : '0' };
    }

    case 'findCourier': {
      // Recovery: switch back to the earlier courier (same seed) that still holds the most XLM.
      const meta = await getMeta();
      const network = meta.network;
      const { server, cfg } = await net(network);
      const current = meta.courierIndex[network];
      let best = { index: current, units: 0n };
      for (let i = 0; i <= current + 1; i++) {
        const units = ((await w.accountXlm(server, cfg, (await courierAt(i)).publicKey())) as bigint | null) ?? 0n;
        if (units > best.units || (units === best.units && i === current)) best = { index: i, units };
      }
      if (best.units < 15_000_000n) throw new Error('no courier from this seed holds enough XLM. Send 3 or more XLM to the courier address.');
      if (best.index !== current) await setMeta({ courierIndex: { ...meta.courierIndex, [network]: best.index } });
      return { courier: (await courierAt(best.index)).publicKey(), index: best.index, xlm: fmt(best.units) };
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
      const { out, impactBps, path } = (await w.quoteSwap(server, cfg, { fromSac: from.sac, toSac: to.sac, units })) as {
        out: bigint;
        impactBps: number;
        path: string[];
      };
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
        to: w.SOROSWAP_ROUTER[network],
        code: from.code,
        amount: fmt(units, from.decimals),
        hostFnXdr: prep.hostFnXdr,
        authXdr: prep.authXdr,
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
        calls: prettyCalls(prep.calls as Decoded[], assets, vault, w.SOROSWAP_ROUTER[network]),
        feeXlm: fmt(prep.feeStroops as bigint),
        warnings,
        needsAck,
        expiresAt: createdAt + SWAP_TTL_MS,
      };
      return preview;
    }

    case 'confirmSwap': {
      const p = pending.get(req.id);
      pending.delete(req.id);
      if (!p || p.kind !== 'swap' || Date.now() - p.createdAt > p.ttlMs) throw new Error('this quote expired, get a new quote');
      if (p.needsAck && !req.acknowledged) throw new Error('confirm the warning first');
      const meta = await getMeta();
      if (meta.network !== p.network) throw new Error('the network changed, get a new quote');
      const { courier, vk } = await keysFor(p.network);
      const { server, cfg } = await net(p.network);
      const { hash } = await w.sendPreparedVaultTx(server, cfg, {
        courier,
        vault: p.vault,
        mlDsaSecret: vk.secretKey,
        hostFnXdr: p.hostFnXdr,
        authXdr: p.authXdr,
      });
      await pushHistory(p.network, { at: Date.now(), kind: 'swap', hash, summary: p.summary, ok: true });
      return hash;
    }

    case 'revealSeed': {
      const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
      await open(keystore, req.password); // the wallet password guards every reveal
      const acct = activeAccount(await getMeta());
      if (acct.seedId === PRIMARY) return open(keystore, req.password);
      return open((extraKeystores as Record<string, unknown>)[acct.seedId], req.password);
    }

    case 'listAccounts': {
      const meta = await getMeta();
      const network = meta.network;
      const { server, cfg } = await net(network);
      const list = accountsSynced(meta);
      return Promise.all(
        list.map(async (a) => {
          let vault = a.vault[network];
          let xlm: string | null = null;
          try {
            const s = await seedFor(a.seedId);
            const courier = courierKeypair(s, a.index * COURIER_STRIDE + a.courierIndex[network]).publicKey();
            if (!vault && FACTORY[network]) vault = ((await w.vaultAddressOf(server, cfg, FACTORY[network], vaultKeys(s, a.index).publicKey)) as string) ?? null;
            const [v, c] = await Promise.all([vault ? w.tokenBalance(server, cfg, w.knownAssets(cfg)[0].sac, vault) : 0n, w.accountXlm(server, cfg, courier)]);
            xlm = fmt((v as bigint) + (((c as bigint | null) ?? 0n) as bigint));
          } catch {
            xlm = null;
          }
          return { id: a.id, name: a.name, imported: a.seedId !== PRIMARY, active: a.id === meta.activeAccount, vault, xlm };
        }),
      );
    }

    case 'selectAccount': {
      const meta = await getMeta();
      const target = meta.accounts.find((a) => a.id === req.id);
      if (!target) throw new Error('unknown account');
      if (target.id === meta.activeAccount) return true;
      pending.clear();
      const accounts = accountsSynced(meta);
      const next = accounts.find((a) => a.id === req.id)!;
      await setMeta({ accounts, activeAccount: next.id, courierIndex: next.courierIndex, vault: next.vault, history: next.history });
      return true;
    }

    case 'addAccount': {
      const meta = await getMeta();
      const accounts = accountsSynced(meta);
      const primaries = accounts.filter((a) => a.seedId === PRIMARY);
      const used = new Set(primaries.map((a) => a.index));
      // Lowest free index: re-adding a removed account brings back the same vault.
      let index = 0;
      while (used.has(index)) index++;
      const acct: Account = {
        id: `a${Date.now().toString(36)}`,
        name: (req.name ?? '').trim().slice(0, 24) || `Account ${accounts.length + 1}`,
        seedId: PRIMARY,
        index,
        courierIndex: { testnet: 0, mainnet: 0 },
        vault: { testnet: null, mainnet: null },
        history: { testnet: [], mainnet: [] },
      };
      pending.clear();
      await setMeta({ accounts: [...accounts, acct], activeAccount: acct.id, courierIndex: acct.courierIndex, vault: acct.vault, history: acct.history });
      return acct.id;
    }

    case 'importAccount': {
      const phrase = normalizeMnemonic(req.mnemonic);
      if (!isValidMnemonic(phrase)) throw new Error('this is not a valid 24-word seed phrase');
      const { keystore, extraKeystores } = await chrome.storage.local.get(['keystore', 'extraKeystores']);
      await open(keystore, req.password); // same password as the wallet
      const extras = (extraKeystores ?? {}) as Record<string, unknown>;
      const { phrases } = await chrome.storage.session.get('phrases');
      const known = [await unlockedPhrase(), ...Object.values((phrases ?? {}) as Record<string, string>)];
      if (known.includes(phrase)) throw new Error('this seed phrase is already in the wallet');
      const seedId = `s${Date.now().toString(36)}`;
      await chrome.storage.local.set({ extraKeystores: { ...extras, [seedId]: await seal(phrase, req.password) } });
      await chrome.storage.session.set({ phrases: { ...((phrases ?? {}) as Record<string, string>), [seedId]: phrase } });
      const meta = await getMeta();
      const accounts = accountsSynced(meta);
      const acct: Account = {
        id: `a${Date.now().toString(36)}`,
        name: (req.name ?? '').trim().slice(0, 24) || `Imported ${accounts.filter((a) => a.seedId !== PRIMARY).length + 1}`,
        seedId,
        index: 0,
        courierIndex: { testnet: 0, mainnet: 0 },
        vault: { testnet: null, mainnet: null },
        history: { testnet: [], mainnet: [] },
      };
      pending.clear();
      await setMeta({ accounts: [...accounts, acct], activeAccount: acct.id, courierIndex: acct.courierIndex, vault: acct.vault, history: acct.history });
      return acct.id;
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
      const accounts = accountsSynced(meta);
      const target = accounts.find((a) => a.id === req.id);
      if (!target) throw new Error('unknown account');
      if (target.seedId === PRIMARY && target.index === 0) throw new Error('the first account cannot be removed');
      if (accounts.length === 1) throw new Error('the wallet needs at least one account');
      const rest = accounts.filter((a) => a.id !== req.id);
      const patch: Partial<Meta> = { accounts: rest };
      if (meta.activeAccount === req.id) {
        const next = rest[0];
        Object.assign(patch, { activeAccount: next.id, courierIndex: next.courierIndex, vault: next.vault, history: next.history });
        pending.clear();
      }
      if (target.seedId !== PRIMARY && !rest.some((a) => a.seedId === target.seedId)) {
        const { extraKeystores } = await chrome.storage.local.get('extraKeystores');
        const extras = { ...((extraKeystores ?? {}) as Record<string, unknown>) };
        delete extras[target.seedId];
        await chrome.storage.local.set({ extraKeystores: extras });
        const { phrases } = await chrome.storage.session.get('phrases');
        const p2 = { ...((phrases ?? {}) as Record<string, string>) };
        delete p2[target.seedId];
        await chrome.storage.session.set({ phrases: p2 });
        cachedSeeds.delete(target.seedId);
      }
      await setMeta(patch);
      return true;
    }

    case 'fundFromAccount': {
      // Pays the active account's courier from another account's courier (both Ed25519, classic payment).
      const meta = await getMeta();
      const network = meta.network;
      const from = accountsSynced(meta).find((a) => a.id === req.fromId);
      if (!from || from.id === meta.activeAccount) throw new Error('pick another account to pay from');
      const s = await seedFor(from.seedId);
      const fromCourier = courierKeypair(s, from.index * COURIER_STRIDE + from.courierIndex[network]);
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const units = w.parseUnits(req.amount, 7) as bigint;
      const spare = ((await w.spendableXlm(server, fromCourier.publicKey())) as bigint) - BigInt(w.COURIER_FEE_CUSHION_XLM * 1e7);
      if (units <= 0n) throw new Error('enter an amount above 0');
      if (units > spare) throw new Error(`${from.name}'s courier can spare at most ${fmt(spare > 0n ? spare : 0n)} XLM`);
      const moved = (await w.payCourier(server, cfg, fromCourier, courier.publicKey(), units)) as { hash: string };
      await pushHistory(network, { at: Date.now(), kind: 'courier', hash: moved.hash, summary: `Received ${fmt(units)} XLM from ${from.name}`, ok: true });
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
      // A swap's output also arrives as a transfer; the swap entry already covers it.
      const ownTx = new Set(local.map((h) => h.hash));
      const incoming = incomingToHistory((cache?.items ?? []).filter((i) => !ownTx.has(i.hash)), vault, knownAddresses(meta, network, cache, own));
      return [...local, ...incoming].sort((a, b) => b.at - a.at);
    }

    case 'scanIncoming': {
      // Reads new transfer events since the last scan and caches them per vault.
      const meta = await getMeta();
      const network = meta.network;
      const vault = await vaultAddress(network);
      const { courier } = await keysFor(network);
      const { server, cfg } = await net(network);
      const cache = await readIncoming(network, vault);
      const latest = (await server.getLatestLedger()).sequence;
      let oldest = 0;
      try {
        oldest = ((await server.getHealth()) as { oldestLedger?: number }).oldestLedger ?? 0;
      } catch {
        oldest = 0;
      }
      let start = cache ? cache.lastLedger + 1 : latest - FIRST_SCAN_LEDGERS;
      start = Math.max(start, latest - MAX_SCAN_LEDGERS, oldest + 1);
      let items = cache?.items ?? [];
      if (start <= latest) {
        const found = (await w.incomingTransfers(server, cfg, [vault, courier.publicKey()], { startLedger: start, endLedger: latest })) as {
          items: Incoming[];
        };
        const seen = new Set(items.map((i) => `${i.hash}:${i.code}:${i.amount}:${i.to}`));
        items = [...found.items.filter((i) => !seen.has(`${i.hash}:${i.code}:${i.amount}:${i.to}`)), ...items].sort((a, b) => b.at - a.at).slice(0, 200);
        await chrome.storage.local.set({ [incomingKey(network, vault)]: { lastLedger: latest, items } satisfies IncomingCache });
      }
      return items.length;
    }

    case 'resetWallet': {
      const { keystore } = await chrome.storage.local.get('keystore');
      await open(keystore, req.password);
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
  'sweep',
  'addTrustline',
  'rotateCourier',
  'findCourier',
  'depositLimits',
  'deposit',
  'listAccounts',
  'scanIncoming',
  'selectAccount',
  'addAccount',
  'importAccount',
  'renameAccount',
  'removeAccount',
  'fundFromAccount',
  'revealSeed',
]);

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse: (r: Reply) => void) => {
  // Only this extension's own pages may talk to the wallet.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  (async () => {
    if (NEEDS_UNLOCK.has(req.type) && !(await unlockedPhrase())) throw new Error('wallet is locked');
    const data = await handle(req);
    await touch();
    return data;
  })()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});
