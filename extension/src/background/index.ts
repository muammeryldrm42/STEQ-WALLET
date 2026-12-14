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
}

const DEFAULT_META: Meta = {
  network: 'testnet',
  courierIndex: { testnet: 0, mainnet: 0 },
  vault: { testnet: null, mainnet: null },
  autoLockMin: 15,
  sentTo: { testnet: [], mainnet: [] },
  history: { testnet: [], mainnet: [] },
  failed: { count: 0, until: 0 },
  slippageBps: 50,
};

// ---------- storage ----------

async function getMeta(): Promise<Meta> {
  const { meta } = await chrome.storage.local.get('meta');
  return { ...DEFAULT_META, ...(meta ?? {}) };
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
let cachedSeed: Uint8Array | null = null;

async function unlockedPhrase(): Promise<string | null> {
  const { phrase } = await chrome.storage.session.get('phrase');
  return phrase ?? null;
}

async function seed(): Promise<Uint8Array> {
  if (cachedSeed) return cachedSeed;
  const phrase = await unlockedPhrase();
  if (!phrase) throw new Error('wallet is locked');
  cachedSeed = seedFromMnemonic(phrase) as Uint8Array;
  return cachedSeed;
}

async function lock() {
  cachedSeed = null;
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
  const s = await seed();
  const courier = courierKeypair(s, meta.courierIndex[network]);
  const vk = vaultKeys(s, 0) as { publicKey: Uint8Array; secretKey: Uint8Array };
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
      poolLabel = `the Soroswap ${a?.code ?? '?'}/${b?.code ?? '?'} pool`;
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
      cachedSeed = null;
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
        cachedSeed = null;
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
        w.usdPrices(server, cfg).catch(() => ({})),
      ]);
      const assets = (vaultBalances as { code: string; name: string; decimals: number; units: bigint }[]).map((b) => {
        const price = (prices as Record<string, { usd: number }>)[b.code]?.usd ?? null;
        const amount = fmt(b.units, b.decimals);
        return { code: b.code, name: b.name, decimals: b.decimals, amount, price, usd: price === null ? null : Number(amount) * price };
      });
      const priced = assets.filter((a) => a.usd !== null);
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
      const s = await seed();
      const oldIndex = meta.courierIndex[network];
      const oldCourier = courierKeypair(s, oldIndex);
      const newCourier = courierKeypair(s, oldIndex + 1);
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
      const s = await seed();
      const { server, cfg } = await net(network);
      const current = meta.courierIndex[network];
      let best = { index: current, units: 0n };
      for (let i = 0; i <= current + 1; i++) {
        const units = ((await w.accountXlm(server, cfg, courierKeypair(s, i).publicKey())) as bigint | null) ?? 0n;
        if (units > best.units || (units === best.units && i === current)) best = { index: i, units };
      }
      if (best.units < 15_000_000n) throw new Error('no courier from this seed holds enough XLM. Send 3 or more XLM to the courier address.');
      if (best.index !== current) await setMeta({ courierIndex: { ...meta.courierIndex, [network]: best.index } });
      return { courier: courierKeypair(s, best.index).publicKey(), index: best.index, xlm: fmt(best.units) };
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
      const { out, impactBps } = (await w.quoteSwap(server, cfg, { fromSac: from.sac, toSac: to.sac, units })) as { out: bigint; impactBps: number };
      const minOut = (out * BigInt(10_000 - bps)) / 10_000n;
      const warnings: string[] = [];
      // Oracle check: compare the pool's price with Reflector (mainnet only).
      let oracle: SwapPreview['oracle'] = null;
      const prices = (await w.usdPrices(server, cfg, [from.code, to.code]).catch(() => ({}))) as Record<string, { usd: number }>;
      if (prices[from.code] && prices[to.code]) {
        const expected = (Number(units) * prices[from.code].usd) / prices[to.code].usd;
        const deviationPct = ((expected - Number(out)) / expected) * 100;
        oracle = { deviationPct, source: 'Reflector oracle' };
        if (deviationPct > 2) warnings.push(`The pool pays ${deviationPct.toFixed(2)}% less than the Reflector oracle price. The pool may be thin or manipulated.`);
      } else if (network === 'testnet') {
        warnings.push('Testnet has no oracle prices, so the pool price is not cross-checked.');
      }
      const impactPct = impactBps / 100;
      if (impactPct > 1) warnings.push(`This trade moves the pool price by ${impactPct.toFixed(2)}%.`);
      if (bps > 100) warnings.push(`High slippage (${bps / 100}%): you may receive up to ${bps / 100}% less than quoted.`);
      const needsAck = impactPct > 5 || (oracle !== null && oracle.deviationPct > 2);
      const prep = await w.prepareVaultSwap(server, cfg, {
        courierPub: courier.publicKey(),
        vault,
        fromSac: from.sac,
        toSac: to.sac,
        units,
        minOut,
        deadlineSec: Math.floor(Date.now() / 1000) + 300,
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
      const { keystore } = await chrome.storage.local.get('keystore');
      return open(keystore, req.password);
    }

    case 'setAutoLock': {
      const minutes = Math.max(1, Math.min(240, Math.round(req.minutes)));
      await setMeta({ autoLockMin: minutes });
      await touch();
      return minutes;
    }

    case 'history': {
      const meta = await getMeta();
      return meta.history[meta.network];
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
