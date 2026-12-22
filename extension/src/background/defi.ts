// The DeFi page: Aquarius liquidity pools and what the vault has in them.
//
// core/aquarius.mjs knows the contracts. This file puts its answers together for the page and plans what the
// vault signs; index.ts shows that plan to the user, signs and sends it.
import { StrKey } from '@stellar/stellar-sdk';
// @ts-expect-error JS module without types
import * as aq from '../../../core/aquarius.mjs';
// @ts-expect-error JS module without types
import { poolDepth, poolMoments, poolSlots, rateFrom } from '../../../core/pool-history.mjs';
// @ts-expect-error JS module without types
import { balances, formatUnits, knownAssets, parseUnits } from '../../../core/wallet.mjs';
import type { DefiAction, DefiData, DefiDay, DefiHistory, DefiPool, DefiPosition, DefiRange, DepthStep, NetworkName } from '../lib/messages';

export interface DefiContext {
  network: NetworkName;
  server: { getLatestLedger(): Promise<{ sequence: number }> };
  /** the node that answers questions about events */
  scanner: { getLatestLedger(): Promise<{ sequence: number }> };
  cfg: unknown;
  vault: string;
  /** dollar prices by asset code, from the oracle; empty on testnet */
  oracle: Record<string, { usd: number }>;
}

interface PoolRef {
  pool: string;
  id: string;
  tokens: [string, string];
}
type Ticks = [number, number];
interface PoolState extends PoolRef {
  kind: 'standard' | 'stable' | 'concentrated';
  feeBps: number;
  keepsBps: number;
  reserves: [bigint, bigint];
  shares: bigint;
  shareToken: string;
  paused: boolean;
  claimPaused: boolean;
  emergency: boolean;
  rewardRate: bigint;
  rewardShares: bigint;
  // a concentrated pool only
  active: bigint;
  sqrt: number;
  tick: number;
  spacing: number;
}
/** what the vault has in a pool: shares, or liquidity in price ranges */
interface Held {
  shares: bigint;
  rewards: boolean;
  ranges?: { range: Ticks; liquidity: bigint }[];
}
/** what a pool owes the vault */
interface Owed {
  aqua: bigint;
  extra: { token: string; units: bigint }[];
}
/** a reward on top of AQUA: units per second for the whole pool, until when in seconds */
interface Extra {
  token: string;
  rate: bigint;
  until: number;
}
interface Asset {
  code: string;
  sac: string;
  decimals: number;
}
type Decoded = { contract: string | null; fn: string; args: unknown[]; subs: Decoded[] };

export const AQUARIUS_ROUTERS = new Set(Object.values(aq.AQUARIUS as Record<string, { router: string }>).map((a) => a.router));
export const AQUARIUS_ERRORS = aq.AQUARIUS_ERRORS as Record<number, string>;

const LIST_TTL_MS = 12 * 60 * 60_000;
const DAY_TTL_MS = 10 * 60_000;
const DAY_LEDGERS = 17_280; // at five seconds each
/** Below this many dollars a pool counts as small: hardly anybody trades there. */
const SMALL_POOL_USD = 1_000;
/** A pool this many percent off the other prices is worth a warning. */
const OFF_MARKET_PCT = 10;

const assetsOf = (cfg: unknown) => new Map((knownAssets(cfg) as Asset[]).map((a) => [a.sac, a]));
const decimalsOf = (assets: Map<string, Asset>) => new Map([...assets.values()].map((a) => [a.sac, a.decimals]));
const nameOf = (s: PoolRef, assets: Map<string, Asset>) => s.tokens.map((t) => assets.get(t)!.code).join('/');
const isEmpty = (s: PoolState) => !(aq.alive(s) as boolean);

// ---------- which pools there are, and which ones the vault is in ----------

async function stored<T>(key: string): Promise<T | undefined> {
  return (await chrome.storage.local.get(key))[key] as T | undefined;
}

/** Aquarius' pools for the tokens STEQ lists: asked for twice a day, and the last answer still serves when nobody answers. */
async function poolList({ network, server, cfg }: DefiContext): Promise<PoolRef[]> {
  const key = `aquarius:${network}`;
  const listed = [...assetsOf(cfg).keys()];
  const saved = await stored<{ at: number; listed: string; pools: PoolRef[] }>(key);
  const usable = saved?.listed === listed.join() ? saved : null; // an update may list other tokens
  if (usable && Date.now() - usable.at < LIST_TTL_MS) return usable.pools;
  try {
    const pools = (await aq.findPools(server, cfg, new Set(listed))) as PoolRef[];
    await chrome.storage.local.set({ [key]: { at: Date.now(), listed: listed.join(), pools } });
    return pools;
  } catch (e) {
    if (usable) return usable.pools;
    throw e;
  }
}

const mineKey = (network: NetworkName, vault: string) => `aquarius:${network}:${vault}`;
/** Pools this vault was seen in, so the home screen can show them without going through every pool. */
const readMine = async (ctx: DefiContext) => (await stored<PoolRef[]>(mineKey(ctx.network, ctx.vault))) ?? [];
const saveMine = (ctx: DefiContext, pools: PoolRef[]) => chrome.storage.local.set({ [mineKey(ctx.network, ctx.vault)]: pools.map(({ pool, id, tokens }) => ({ pool, id, tokens })) });

export async function rememberPool(ctx: Pick<DefiContext, 'network' | 'vault'>, ref: PoolRef) {
  const now = await readMine(ctx as DefiContext);
  if (!now.some((p) => p.pool === ref.pool)) await saveMine(ctx as DefiContext, [...now, ref]);
}

/** The pools for the tokens STEQ lists, and the ones this vault is in: Aquarius may have taken one off its list. */
async function everyPool(ctx: DefiContext): Promise<PoolRef[]> {
  const [list, mine] = [await poolList(ctx), await readMine(ctx)];
  return [...list, ...mine.filter((p) => !list.some((x) => x.pool === p.pool))];
}

/** What these pools hold right now. Two unlike tokens in a "stable" pool is a trap: such a pool is left out. */
async function statesOf({ server, cfg }: DefiContext, pools: PoolRef[], assets: Map<string, Asset>): Promise<PoolState[]> {
  const states = (await aq.poolStates(server, cfg, pools.filter((p) => p.tokens.every((t) => assets.has(t))))) as PoolState[];
  return states.filter((s) => s.kind !== 'stable' || aq.worthTheSame(...s.tokens.map((t) => assets.get(t)!.code)));
}

// ---------- the page ----------

/** Dollar prices by token contract: the oracle's, and for the other tokens the ones the deepest pools give. */
function pricesOf({ cfg, oracle }: DefiContext, states: PoolState[], assets: Map<string, Asset>): Record<string, number> {
  const known = Object.fromEntries((knownAssets(cfg) as Asset[]).flatMap((a) => (oracle[a.code] ? [[a.sac, oracle[a.code].usd]] : [])));
  return aq.pricesFromPools(states, known, decimalsOf(assets));
}

function toPool(ctx: DefiContext, s: PoolState, assets: Map<string, Asset>, held: Map<string, bigint>, usd: Record<string, number>, extras: Extra[], mine: DefiPosition | null): DefiPool {
  const decimals = decimalsOf(assets);
  const value = aq.usdOf(s, s.reserves, usd, decimals) as number | null;
  return {
    pool: s.pool,
    kind: s.kind,
    tokens: s.tokens.map((t, i) => ({
      code: assets.get(t)!.code,
      sac: t,
      decimals: assets.get(t)!.decimals,
      inPool: formatUnits(s.reserves[i], assets.get(t)!.decimals),
      balance: formatUnits(held.get(t) ?? 0n, assets.get(t)!.decimals),
      price: usd[t] ?? null,
    })) as DefiPool['tokens'],
    feePct: s.feeBps / 100,
    keepsPct: s.keepsBps / 100,
    usd: value,
    small: value !== null && value < SMALL_POOL_USD,
    aquaPerDay: s.rewardRate > 0n ? formatUnits(s.rewardRate * 86_400n, 7) : null,
    aquaYearPct: aq.rewardsPerYear(s, value, { rate: s.rewardRate, usd: usd[aq.AQUARIUS[ctx.network].aqua] }) as number | null,
    // anyone can add a reward: only tokens STEQ lists are worth a mention
    extra: extras.flatMap(({ token, rate, until }) => {
      const asset = assets.get(token);
      if (!asset) return [];
      return [{ code: asset.code, perDay: formatUnits(rate * 86_400n, asset.decimals), yearPct: aq.rewardsPerYear(s, value, { rate, usd: usd[token], decimals: asset.decimals }) as number | null, until: until * 1000 }];
    }),
    paused: s.paused,
    ...(s.kind === 'concentrated' && { curve: { sqrt: s.sqrt, tick: s.tick, spacing: s.spacing, active: Number(s.active), rewarded: Number(s.rewardShares), aquaUsd: usd[aq.AQUARIUS[ctx.network].aqua] ?? null } }),
    mine,
  };
}

/** The vault's price ranges in a concentrated pool. The home screen (`brief`) does not show their fees. */
function rangesOf(ctx: DefiContext, s: PoolState, held: Held, assets: Map<string, Asset>, usd: Record<string, number>, brief: boolean): Promise<(DefiRange & { units: [bigint, bigint] })[]> {
  const text = (units: bigint[]) => units.map((x, i) => formatUnits(x, assets.get(s.tokens[i])!.decimals)) as [string, string];
  return Promise.all(
    (held.ranges ?? []).map(async ({ range, liquidity }) => {
      const units = (aq.rangeAmounts(Number(liquidity), s.sqrt, range) as number[]).map((x) => BigInt(Math.floor(x))) as [bigint, bigint];
      const fees = brief ? [0n, 0n] : ((await aq.rangeFees(ctx.server, ctx.cfg, s, ctx.vault, range)) as bigint[]);
      return { ticks: range, units, amounts: text(units), usd: aq.usdOf(s, units, usd, decimalsOf(assets)) as number | null, fees: text(fees), active: aq.inRange(s.tick, range) as boolean };
    }),
  );
}

async function positionOf(ctx: DefiContext, s: PoolState, held: Held, brief: boolean, assets: Map<string, Asset>, usd: Record<string, number>): Promise<DefiPosition | null> {
  const { shares } = held;
  const rewards = held.rewards && !brief; // the home screen does not show rewards
  const nothing: Owed = { aqua: 0n, extra: [] };
  const read = rewards ? ((await aq.poolRewards(ctx.server, ctx.cfg, s, ctx.vault).catch(() => null)) as Owed | null) : nothing;
  const owed = read ?? nothing; // a node that does not answer leaves the rest of the page as it is
  if (shares <= 0n && read && owed.aqua <= 0n && !owed.extra.length) return null; // left the pool, and nothing to collect
  const ranges = await rangesOf(ctx, s, held, assets, usd, brief);
  const amounts = s.kind === 'concentrated' ? ranges.reduce((sum, r) => sum.map((x, i) => x + r.units[i]), [0n, 0n]) : (aq.shareAmounts(s, shares) as bigint[]);
  return {
    pct: s.kind === 'concentrated' ? null : s.shares > 0n ? (Number(shares) / Number(s.shares)) * 100 : 0,
    amounts: amounts.map((a, i) => formatUnits(a, assets.get(s.tokens[i])!.decimals)) as [string, string],
    usd: aq.usdOf(s, amounts, usd, decimalsOf(assets)) as number | null,
    aqua: formatUnits(owed.aqua, 7),
    extra: owed.extra.map((x) => ({ code: assets.get(x.token)?.code ?? `${x.token.slice(0, 4)}…${x.token.slice(-4)}`, amount: formatUnits(x.units, assets.get(x.token)?.decimals ?? 7) })),
    ranges: ranges.map(({ units: _, ...r }) => r).sort((a, b) => a.ticks[0] - b.ticks[0]),
  };
}

/** Everything the DeFi page shows, or with `onlyMine` just the pools this vault is known to be in. */
export async function defiPage(ctx: DefiContext, onlyMine = false): Promise<DefiData> {
  const router = aq.AQUARIUS[ctx.network].router as string;
  const list = await (onlyMine ? readMine : everyPool)(ctx);
  if (!list.length) return { router, pools: [] };
  const assets = assetsOf(ctx.cfg);
  const states = await statesOf(ctx, list, assets);
  const [held, positions, extras] = await Promise.all([
    balances(ctx.server, ctx.cfg, ctx.vault) as Promise<{ sac: string; units: bigint }[]>,
    aq.poolPositions(ctx.server, ctx.cfg, states, ctx.vault) as Promise<Map<string, Held>>,
    (onlyMine ? new Map() : aq.poolExtras(ctx.server, states)) as Promise<Map<string, Extra[]>>,
  ]);
  const byToken = new Map(held.map((b) => [b.sac, b.units]));
  const usd = pricesOf(ctx, states, assets);
  const mine = new Map<string, DefiPosition>();
  await Promise.all(
    states
      .filter((s) => positions.has(s.pool))
      .map(async (s) => {
        const position = await positionOf(ctx, s, positions.get(s.pool)!, onlyMine, assets, usd);
        if (position) mine.set(s.pool, position);
      }),
  );
  if (!onlyMine) await saveMine(ctx, states.filter((s) => mine.has(s.pool)));
  const pools = states.filter((s) => mine.has(s.pool) || !isEmpty(s)).map((s) => toPool(ctx, s, assets, byToken, usd, extras.get(s.pool) ?? [], mine.get(s.pool) ?? null));
  // the largest first; without prices (testnet) by how much of the first token both pools share
  const size = (p: DefiPool) => p.usd ?? Number(p.tokens.find((t) => t.code === 'XLM')?.inPool ?? p.tokens[0].inPool) / 1e12;
  return { router, pools: pools.sort((a, b) => size(b) - size(a)) };
}

async function poolNow(ctx: DefiContext, pool: string, assets: Map<string, Asset>): Promise<PoolState> {
  const [state] = await statesOf(ctx, (await everyPool(ctx)).filter((p) => p.pool === pool), assets);
  if (!state) throw new Error(AQUARIUS_ERRORS[301]);
  return state;
}

const days = new Map<string, { at: number; day: DefiDay }>();
/**
 * What was traded over the last day, read from the pools' events, and what that means for the liquidity in them:
 * for one pool, or for every pool of the list that is not small.
 */
export async function defiDays(ctx: DefiContext, only?: string): Promise<Record<string, DefiDay>> {
  const assets = assetsOf(ctx.cfg);
  const decimals = decimalsOf(assets);
  const states = (await statesOf(ctx, await everyPool(ctx), assets)).filter((s) => !isEmpty(s));
  const usd = pricesOf(ctx, states, assets);
  const wanted = states.filter((s) => (only ? s.pool === only : ((aq.usdOf(s, s.reserves, usd, decimals) as number | null) ?? 0) >= SMALL_POOL_USD));
  const missing = wanted.filter((s) => Date.now() - (days.get(s.pool)?.at ?? 0) > DAY_TTL_MS);
  const endLedger = missing.length ? Number((await ctx.scanner.getLatestLedger()).sequence) : 0;
  const startLedger = endLedger - DAY_LEDGERS;
  /** a trade in dollars: the dollar side of it, or what was paid in */
  const sizeOf = (s: PoolState, amounts: [bigint, bigint], from: 0 | 1) => {
    const sides = amounts.map((x, i) => (Number(x) / 10 ** decimals.get(s.tokens[i])!) * (usd[s.tokens[i]] ?? 0));
    const best = (aq.dollarSide(s.tokens.map((t) => assets.get(t)!.code)) as 0 | 1 | null) ?? from;
    return aq.tradeSize(sides[best], sides[1 - best]) as number;
  };
  for (let i = 0; i < missing.length; i += aq.TRADES_AT_ONCE) {
    const part = missing.slice(i, i + aq.TRADES_AT_ONCE);
    const { byPool, lastLedger } = (await aq.poolTrades(ctx.scanner, part, { startLedger, endLedger }, sizeOf)) as { byPool: Map<string, { trades: number; paidIn: [bigint, bigint]; size: number }>; lastLedger: number };
    const seconds = (lastLedger - startLedger) * 5;
    for (const s of part) {
      const { trades, paidIn, size } = byPool.get(s.pool)!;
      const [value, paid] = [s.reserves, paidIn].map((x) => aq.usdOf(s, x, usd, decimals) as number | null);
      days.set(s.pool, {
        at: Date.now(),
        day: {
          trades,
          hours: Math.round(seconds / 3600),
          volume: paidIn.map((x, j) => formatUnits(x, assets.get(s.tokens[j])!.decimals)) as [string, string],
          usd: paid !== null ? size : null,
          // fees are taken from what is paid in
          feesYearPct: value !== null && paid !== null ? (aq.feesPerYear(s, value, paid, seconds) as number | null) : null,
        },
      });
    }
  }
  return Object.fromEntries(wanted.map((s) => [s.pool, days.get(s.pool)!.day]));
}

// ---------- a pool's charts ----------

type Moment = { ledger: number; t: number };
/** What was read of a pool's events, from one ledger to another without a gap. */
interface Past {
  from: number;
  to: number;
  moments: Moment[];
}
const pasts = new Map<string, Past>();
const reading = new Map<string, Promise<unknown>>();
/** Public nodes keep events for seven days; a little less, so that a question never comes too late. */
const PAST_LEDGERS = 7 * DAY_LEDGERS - 400;
const PASTS_KEPT = 6;

/** Adds what is missing to the pool's past: what happened since, then day by day backwards. False when the nodes gave up. */
async function readPast(ctx: DefiContext, s: PoolState, past: Past, latest: number, ledgers: number): Promise<boolean> {
  const read = (startLedger: number, endLedger: number) => poolMoments(ctx.scanner, s, { startLedger, endLedger }) as Promise<{ moments: Moment[]; lastLedger: number; complete: boolean }>;
  if (past.from <= past.to && latest > past.to) {
    const { moments, lastLedger } = await read(past.to + 1, latest);
    past.moments.push(...moments);
    past.to = lastLedger;
  }
  for (let end = past.from - 1; end >= latest - ledgers; end = past.from - 1) {
    const start = Math.max(end - DAY_LEDGERS + 1, latest - ledgers);
    const part = await read(start, end).catch((e) => {
      if (past.from > past.to) throw e; // nothing to show at all
      return null;
    });
    if (!part?.complete) return false; // a gap would draw a wrong line
    past.moments.unshift(...part.moments);
    past.from = start;
  }
  return true;
}

/** A pool's events of the last days, read or completed. One reader per pool at a time, so that no part is read twice. */
async function pastOf(ctx: DefiContext, s: PoolState, days: number) {
  const key = `${ctx.network}:${s.pool}`;
  const run = (reading.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const latest = Number((await ctx.scanner.getLatestLedger()).sequence);
      let past = pasts.get(key);
      if (!past || latest - past.to > DAY_LEDGERS) past = { from: latest + 1, to: latest, moments: [] };
      const ledgers = Math.min(Math.max(1, Math.round(days)) * DAY_LEDGERS, PAST_LEDGERS);
      const complete = await readPast(ctx, s, past, latest, ledgers);
      pasts.delete(key); // the ones used last stay
      pasts.set(key, past);
      for (const old of [...pasts.keys()].slice(0, -PASTS_KEPT)) pasts.delete(old);
      return { moments: past.moments.filter((m) => m.ledger >= latest - ledgers), latest, start: Math.max(past.from, latest - ledgers), complete };
    });
  reading.set(key, run);
  return run;
}

/** A pool below this many dollars does not say what a token was worth. */
const REFERENCE_USD = 10_000;
/**
 * What a pool's amounts were worth in dollars at the time. A dollar token counts as it is. For any other pair, one of
 * its tokens is looked up in the pool where it trades for dollars, ordinary pools first: they have fewer events to read.
 */
async function measureOf(ctx: DefiContext, s: PoolState, days: number, states: PoolState[], assets: Map<string, Asset>, usd: Record<string, number>) {
  const codesOf = (x: PoolState) => x.tokens.map((t) => assets.get(t)!.code);
  const decimals = decimalsOf(assets);
  const dollar = aq.dollarSide(codesOf(s)) as 0 | 1 | null;
  if (dollar !== null) return { anchor: dollar, rate: usd[s.tokens[dollar]], todaysPrices: false };
  const worthOf = (x: PoolState) => (aq.usdOf(x, x.reserves, usd, decimals) as number | null) ?? 0;
  const references = ([0, 1] as const).flatMap((anchor) =>
    states.flatMap((x) => {
      const side = aq.dollarSide(codesOf(x)) as 0 | 1 | null;
      return side !== null && x.kind !== 'stable' && x.tokens[1 - side] === s.tokens[anchor] && worthOf(x) >= REFERENCE_USD ? [{ anchor, x, side }] : [];
    }),
  );
  const [best] = references.sort((a, b) => Number(b.x.kind === 'standard') - Number(a.x.kind === 'standard') || worthOf(b.x) - worthOf(a.x));
  if (best) {
    const past = await pastOf(ctx, best.x, days).catch(() => null);
    const slots = past?.complete ? (poolSlots(past.moments, best.x, best.x.tokens.map((t) => decimals.get(t)), { anchor: best.side, rate: 1 }) as DefiHistory['slots']) : [];
    if (slots.length) return { anchor: best.anchor, rate: rateFrom(slots, best.side === 0, usd[best.x.tokens[best.side]]) as (t: number) => number, todaysPrices: false };
  }
  return { anchor: 1 as const, rate: usd[s.tokens[1]], todaysPrices: true };
}

/** Price, trades and what the pool held over the last days (at most seven), from the pool's own events. */
export async function defiHistory(ctx: DefiContext, pool: string, days: number): Promise<DefiHistory> {
  const assets = assetsOf(ctx.cfg);
  const states = (await statesOf(ctx, await everyPool(ctx), assets)).filter((x) => x.pool === pool || !isEmpty(x));
  const s = states.find((x) => x.pool === pool);
  if (!s) throw new Error(AQUARIUS_ERRORS[301]);
  const { moments, latest, start, complete } = await pastOf(ctx, s, days);
  const now = Math.floor(Date.now() / 1000);
  const codes = s.tokens.map((t) => assets.get(t)!.code);
  const usd = pricesOf(ctx, states, assets);
  const priced = s.tokens.every((t) => usd[t] !== undefined);
  const xlm = codes[0] === 'XLM' ? 0 : 1; // or the second token, where there is no XLM
  // on testnet there are no prices: counted in XLM
  const { todaysPrices, ...measure } = priced ? await measureOf(ctx, s, days, states, assets, usd) : { anchor: xlm, rate: 1, todaysPrices: false };
  const present = { ledger: latest, t: now, reserves: s.reserves.map(Number), ...(s.kind === 'concentrated' && { sqrt: s.sqrt }) };
  return {
    slots: poolSlots([...moments, present], s, s.tokens.map((t) => assets.get(t)!.decimals), measure) as DefiHistory['slots'],
    from: now - (latest - start) * 5,
    to: now,
    complete,
    unit: priced ? 'usd' : codes[xlm],
    quote: s.kind === 'concentrated' ? 1 : ((aq.dollarSide(codes) as 0 | 1 | null) ?? xlm),
    todaysPrices,
  };
}

/** How a concentrated pool's liquidity is spread over the prices. */
export async function defiDepth(ctx: DefiContext, pool: string): Promise<DepthStep[]> {
  const s = await poolNow(ctx, pool, assetsOf(ctx.cfg));
  return s.kind === 'concentrated' ? ((await poolDepth(ctx.server, s)) as DepthStep[]) : [];
}

// ---------- what the vault signs ----------

export interface DefiPlan {
  func: unknown;
  /** true only when the simulated calls are exactly this plan's */
  isExactly: (calls: Decoded[]) => boolean;
  title: string;
  details: { label: string; value: string }[];
  warnings: string[];
  /** why this deposit costs more than any later one, when it does */
  first?: string;
  ref: PoolRef;
  /** what happened, from the answer of the pool */
  summary: (answer: unknown) => string;
  /** a call to the pool itself in words, or null when it is another one */
  line?: (call: Decoded) => string | null;
}

const pct = (n: number) => `${n.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%`;
const day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const SEPARATE = 'Aquarius is a separate protocol: its contracts hold what you add, and STEQ has no control over them.';

/** What speaks against adding to this pool right now. */
async function poolWarnings(ctx: DefiContext, s: PoolState, assets: Map<string, Asset>): Promise<string[]> {
  const usd = pricesOf(ctx, await statesOf(ctx, await everyPool(ctx), assets), assets);
  const off = aq.offMarket(s, usd, decimalsOf(assets)) as number | null;
  return [
    ...(off !== null && off > OFF_MARKET_PCT ? [`This pool's price is ${pct(off)} away from the market. Traders will put that right, at the expense of whoever is in the pool.`] : []),
    ...(s.emergency && ctx.network === 'mainnet' ? ['Aquarius has put this pool into emergency mode: its code can be changed without the usual waiting time. Better not to add to it now.'] : []),
  ];
}

async function earnings(ctx: DefiContext, s: PoolState, assets: Map<string, Asset>): Promise<string> {
  const extras = (((await aq.poolExtras(ctx.server, [s])) as Map<string, Extra[]>).get(s.pool) ?? []).filter((x) => assets.has(x.token)).map((x) => `${assets.get(x.token)!.code} until ${day(x.until * 1000)}`);
  return [`your share of ${pct((s.feeBps * s.keepsBps) / 1_000_000)} of every trade`, ...(s.rewardRate > 0n ? ['AQUA'] : []), ...extras].join(' + ');
}

/** A price for people: four digits that count. */
const price = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 4 });

/** Adding to, taking out of and claiming from a price range of a concentrated pool. The vault calls the pool itself. */
async function planRange(ctx: DefiContext, req: Extract<DefiAction, { action: 'add' | 'remove' | 'claimFees' }>, s: PoolState, assets: Map<string, Asset>, slippageBps: number): Promise<DefiPlan> {
  const { vault, server, cfg } = ctx;
  const pair = s.tokens.map((t) => assets.get(t)!) as [Asset, Asset];
  const decimals = pair.map((a) => a.decimals);
  const name = nameOf(s, assets);
  const show = (amounts: bigint[]) => amounts.map((a, i) => (a > 0n ? `${formatUnits(a, decimals[i])} ${pair[i].code}` : '')).filter(Boolean).join(' + ') || `0 ${pair[0].code}`;
  const lowest = (aq.fullRange(s.spacing) as Ticks)[0];
  const words = (r: Ticks) => (aq.isFullRange(r, s.spacing) ? 'every price' : `${price(aq.priceAt(r[0], decimals))} to ${price(aq.priceAt(r[1], decimals))} ${pair[1].code} per ${pair[0].code}`);
  const range = req.range as Ticks | undefined;
  if (!Array.isArray(range) || range.length !== 2 || !range.every((t) => Number.isInteger(t) && t % s.spacing === 0) || range[0] >= range[1] || range[0] < lowest || range[1] > -lowest) throw new Error('choose a price range');
  const inside = aq.inRange(s.tick, range) as boolean;
  /** What the pool is asked to do, read back from the call itself. */
  const line = (c: Decoded): string | null => {
    const [who, from, to, third, fourth] = c.args as [string, number, number, unknown, unknown];
    const at = `Aquarius ${name} pool ${s.pool}: `;
    const amounts = (x: unknown) => show((x as (string | bigint)[]).map(BigInt));
    if (c.contract !== s.pool || who !== vault) return null;
    if (c.fn === 'deposit_position') return `${at}add at most ${amounts(third)} from your vault, for ${words([from, to])}, for at least ${String(fourth)} liquidity. What does not fit comes back`;
    if (c.fn === 'withdraw_position') return `${at}take ${String(third)} liquidity out for ${words([from, to])}, with all its trading fees, for at least ${amounts(fourth)}, paid to your vault`;
    if (c.fn === 'claim_position_fees') return `${at}pay the trading fees earned for ${words([from, to])} to your vault`;
    return null;
  };
  const plan = (action: string, params: Record<string, unknown>, rest: Pick<DefiPlan, 'title' | 'details' | 'warnings' | 'summary' | 'first'>): DefiPlan => {
    const all = { vault, state: s, range, ...params };
    return {
      func: aq.aquariusCalls[action]('', all),
      isExactly: (calls) => aq.isExactly(action, '', all, calls),
      ref: { pool: s.pool, id: s.id, tokens: s.tokens },
      line,
      ...rest,
    };
  };
  const limit = { label: 'Price protection', value: `If the price moves by more than ${pct(slippageBps / 100)} first, it fails and no tokens move` };

  if (req.action === 'add') {
    if (s.paused) throw new Error(AQUARIUS_ERRORS[205]);
    if (isEmpty(s)) throw new Error('this pool is empty: whoever adds to it first sets its price, and STEQ leaves that to others');
    const typed = req.token === 1 ? 1 : 0;
    const units = parseUnits(req.amount, decimals[typed]) as bigint;
    if (units <= 0n) throw new Error('enter an amount');
    const held = new Map(((await balances(server, cfg, vault)) as { sac: string; units: bigint }[]).map((b) => [b.sac, b.units]));
    const amounts = aq.matchingInRange(s, range, typed, units) as [bigint, bigint] | null;
    if (!amounts) throw new Error(`the price is outside this range, so it takes only ${pair[1 - typed].code} now`);
    pair.forEach((a, i) => {
      const has = held.get(a.sac) ?? 0n;
      // the price moved a hair since the page filled in "all of it": then all of it is what is meant
      if (amounts[i] > has && i !== typed && amounts[i] - has <= has / 100n) amounts[i] = has;
      if (amounts[i] > has) throw new Error(`${i === typed ? '' : `this also takes ${formatUnits(amounts[i], a.decimals)} ${a.code}; `}your vault has ${formatUnits(has, a.decimals)} ${a.code}`);
    });
    const { spent, liquidity } = (await aq.estimateRangeDeposit(server, cfg, s, range, amounts)) as { spent: bigint[]; liquidity: bigint };
    if (liquidity <= 0n) throw new Error(AQUARIUS_ERRORS[2018]);
    const minLiquidity = aq.leastLiquidity(liquidity, amounts, s.sqrt, range, slippageBps) as bigint;
    const known = ((await aq.poolPositions(server, cfg, [s], vault)) as Map<string, Held>).get(s.pool)?.ranges ?? [];
    return plan(
      'depositRange',
      { amounts, minLiquidity },
      {
        title: `Add to the ${name} pool`,
        details: [
          { label: 'You add (about)', value: show(spent) },
          { label: 'At most', value: show(amounts) },
          { label: 'Price range', value: words(range) },
          { label: 'You earn', value: `${await earnings(ctx, s, assets)}${aq.isFullRange(range, s.spacing) ? '' : inside ? ', while the price is in this range' : ', only once the price is in this range'}` },
          limit,
        ],
        warnings: [
          ...(await poolWarnings(ctx, s, assets)),
          ...(inside ? [] : [`The price is ${price(aq.priceNow(s, decimals))} ${pair[1].code} per ${pair[0].code} now, outside this range: it earns nothing until the price gets there.`]),
          aq.isFullRange(range, s.spacing)
            ? 'You can take it out at any time. When the two prices drift apart you get back more of the cheaper token and less of the other, which can be worth less than if you had just kept both.'
            : `You can take it out at any time. When the price leaves this range it earns nothing, and all of it has turned into the token that lost value against the other. The narrower the range, the sooner that happens. Nothing moves the range for you.`,
          SEPARATE,
        ],
        first: known.some((r) => String(r.range) === String(range)) ? undefined : 'Your first deposit into a price range costs more, because the ledger sets up your place in it',
        summary: (answer) => `Added ${show(((answer as unknown[])[0] as (string | bigint)[]).map(BigInt))} to the Aquarius ${name} pool, for ${words(range)}`,
      },
    );
  }

  const mine = ((await aq.poolPositions(server, cfg, [s], vault)) as Map<string, Held>).get(s.pool)?.ranges?.find((r) => String(r.range) === String(range));
  if (!mine || mine.liquidity <= 0n) throw new Error(AQUARIUS_ERRORS[2118]);
  const fees = (await aq.rangeFees(server, cfg, s, vault, range)) as [bigint, bigint];
  if (req.action === 'claimFees') {
    if (fees.every((f) => f <= 0n)) throw new Error('there are no trading fees to claim yet');
    return plan(
      'claimFees',
      {},
      {
        title: `Claim trading fees from the ${name} pool`,
        details: [
          { label: 'You receive', value: `${show(fees)} or a little more, into your vault` },
          { label: 'Price range', value: words(range) },
          { label: 'Your liquidity', value: 'stays in the pool' },
        ],
        warnings: [],
        summary: (answer) => `Claimed ${show((answer as (string | bigint)[]).map(BigInt))} trading fees from the Aquarius ${name} pool`,
      },
    );
  }

  if (!Number.isInteger(req.percent) || req.percent < 1 || req.percent > 100) throw new Error('choose how much to take out: 1% to 100%');
  const liquidity = req.percent === 100 ? mine.liquidity : (mine.liquidity * BigInt(req.percent)) / 100n;
  const total = liquidity > 0n ? ((await aq.estimateRangeWithdraw(server, cfg, s, vault, range, liquidity)) as bigint[]) : [0n, 0n];
  if (total.every((x) => x <= 0n)) throw new Error('that is too little to take out');
  // the fees come along in full, and they can only have grown by then
  const minAmounts = (aq.leastAmounts(liquidity, s.sqrt, range, slippageBps) as bigint[]).map((x, i) => (x + fees[i] > total[i] ? total[i] : x + fees[i]));
  return plan(
    'withdrawRange',
    { liquidity, minAmounts },
    {
      title: `Take out of the ${name} pool`,
      details: [
        { label: 'You take out', value: `${req.percent}% of what you have for ${words(range)}` },
        { label: 'You receive (about)', value: show(total) },
        ...(fees.some((f) => f > 0n) ? [{ label: 'Trading fees in it', value: show(fees) }] : []),
        limit,
      ],
      warnings: [],
      summary: (answer) => `Took ${show((answer as (string | bigint)[]).map(BigInt))} out of the Aquarius ${name} pool`,
    },
  );
}

export async function planDefi(ctx: DefiContext, req: DefiAction, slippageBps: number): Promise<DefiPlan> {
  const { vault, server, cfg } = ctx;
  const assets = assetsOf(cfg);
  const s = await poolNow(ctx, req.pool, assets);
  const router = aq.AQUARIUS[ctx.network].router as string;
  const name = nameOf(s, assets);
  const show = (amounts: bigint[]) => amounts.map((a, i) => `${formatUnits(a, assets.get(s.tokens[i])!.decimals)} ${assets.get(s.tokens[i])!.code}`).join(' + ');
  if (s.kind === 'concentrated' && (req.action === 'add' || req.action === 'remove' || req.action === 'claimFees')) return planRange(ctx, req, s, assets, slippageBps);
  if (req.action === 'claimFees') throw new Error('this pool pays its trading fees out with your share');
  const plan = (action: string, params: Record<string, unknown>, rest: Pick<DefiPlan, 'title' | 'details' | 'warnings' | 'summary' | 'first'>): DefiPlan => ({
    func: aq.aquariusCalls[action](router, { vault, state: s, ...params }),
    isExactly: (calls) => aq.isExactly(action, router, { vault, state: s, ...params }, calls),
    ref: { pool: s.pool, id: s.id, tokens: s.tokens },
    ...rest,
  });
  const warnings: string[] = [];
  const limit = `If the pool moves by more than ${pct(slippageBps / 100)} first, it fails and no tokens move`;

  if (req.action === 'add') {
    if (s.paused) throw new Error(AQUARIUS_ERRORS[205]);
    if (isEmpty(s)) throw new Error('this pool is empty: whoever adds to it first sets its price, and STEQ leaves that to others');
    const typed = req.token === 1 ? 1 : 0;
    const units = parseUnits(req.amount, assets.get(s.tokens[typed])!.decimals) as bigint;
    if (units <= 0n) throw new Error('enter an amount');
    const held = new Map(((await balances(server, cfg, vault)) as { sac: string; units: bigint }[]).map((b) => [b.sac, b.units]));
    const amounts = aq.matchingAmounts(s, typed, units) as [bigint, bigint];
    s.tokens.forEach((t, i) => {
      const { code, decimals } = assets.get(t)!;
      const has = held.get(t) ?? 0n;
      // the pool moved a hair since the page filled in "all of it": then all of it is what is meant
      if (amounts[i] > has && i !== typed && amounts[i] - has <= has / 1_000n) amounts[i] = has;
      if (amounts[i] > has) throw new Error(`${i === typed ? '' : `this also takes ${formatUnits(amounts[i], decimals)} ${code}; `}your vault has ${formatUnits(has, decimals)} ${code}`);
    });
    const shares = (await aq.estimateDeposit(server, cfg, s, amounts)) as bigint;
    const minShares = aq.atLeast(shares, slippageBps) as bigint;
    if (minShares <= 0n) throw new Error(AQUARIUS_ERRORS[2018]);
    const mine = ((await aq.poolPositions(server, cfg, [s], vault)) as Map<string, Held>).get(s.pool)?.shares ?? 0n;
    warnings.push(...(await poolWarnings(ctx, s, assets)));
    warnings.push(
      s.kind === 'stable'
        ? 'You can take your share out at any time. If one of the two tokens loses its value, the pool ends up with mostly that one, and so do you.'
        : 'You can take your share out at any time. When the two prices drift apart you get back more of the cheaper token and less of the other, which can be worth less than if you had just kept both.',
    );
    warnings.push(SEPARATE);
    return plan('deposit', { amounts, minShares }, {
      title: `Add to the ${name} pool`,
      details: [
        { label: 'You add (at most)', value: show(amounts) },
        { label: 'Your share of the pool', value: pct((Number(mine + shares) / Number(s.shares + shares)) * 100) },
        { label: 'You earn', value: await earnings(ctx, s, assets) },
        { label: 'Price protection', value: limit },
      ],
      warnings,
      first: mine === 0n ? 'Your first deposit into a pool costs more, because the ledger sets up your place in it' : undefined,
      summary: (answer) => `Added ${show(((answer as unknown[])[0] as (string | bigint)[]).map(BigInt))} to the Aquarius ${name} pool`,
    });
  }

  const position = ((await aq.poolPositions(server, cfg, [s], vault)) as Map<string, Held>).get(s.pool);
  if (req.action === 'remove') {
    if (!position || position.shares <= 0n) throw new Error('you have nothing in this pool');
    if (!Number.isInteger(req.percent) || req.percent < 1 || req.percent > 100) throw new Error('choose how much to take out: 1% to 100%');
    const shares = req.percent === 100 ? position.shares : (position.shares * BigInt(req.percent)) / 100n;
    const out = aq.shareAmounts(s, shares) as bigint[];
    if (shares <= 0n || out.every((x) => x <= 0n)) throw new Error('that is too little to take out');
    const minAmounts = out.map((x) => aq.atLeast(x, slippageBps) as bigint);
    const owed = req.percent === 100 && position.rewards ? (((await aq.poolRewards(server, cfg, s, vault).catch(() => null)) as Owed | null)?.aqua ?? 0n) : 0n;
    return plan('withdraw', { shares, minAmounts }, {
      title: `Take out of the ${name} pool`,
      details: [
        { label: 'You take out', value: `${req.percent}% of your share` },
        { label: 'You receive (about)', value: show(out) },
        { label: 'At least', value: show(minAmounts) },
        { label: 'Price protection', value: limit },
      ],
      warnings: owed > 0n ? [`The ${formatUnits(owed, 7)} AQUA you have earned here does not come along. It stays yours: claim it on this page, before or after.`] : [],
      summary: (answer) => `Took ${show((answer as (string | bigint)[]).map(BigInt))} out of the Aquarius ${name} pool`,
    });
  }

  if (s.claimPaused) throw new Error(AQUARIUS_ERRORS[207]);
  const owed = (await aq.poolRewards(server, cfg, s, vault)) as Owed;
  const liquidity = position && position.shares > 0n ? [{ label: 'Your liquidity', value: 'stays in the pool' }] : [];
  if (req.action === 'claim') {
    if (owed.aqua <= 0n) throw new Error('there is no AQUA to claim yet');
    return plan('claim', {}, {
      title: `Claim AQUA from the ${name} pool`,
      details: [
        { label: 'You receive', value: `${formatUnits(owed.aqua, 7)} AQUA or a little more, into your vault` },
        ...liquidity,
      ],
      warnings: [],
      summary: (answer) => `Claimed ${formatUnits(BigInt(answer as string | bigint), 7)} AQUA from the Aquarius ${name} pool`,
    });
  }
  if (!owed.extra.length) throw new Error('there is nothing to claim yet');
  const code = (t: string) => assets.get(t)?.code ?? `${t.slice(0, 4)}…${t.slice(-4)}`;
  const list = (items: [string, bigint][]) => items.map(([t, units]) => `${formatUnits(units, assets.get(t)?.decimals ?? 7)} ${code(t)}`).join(' + ');
  const strangers = owed.extra.filter((x) => !assets.has(x.token)).map((x) => x.token);
  return plan('claimExtra', {}, {
    title: `Claim extra rewards from the ${name} pool`,
    details: [
      { label: 'You receive', value: `${list(owed.extra.map((x) => [x.token, x.units]))}, into your vault` },
      { label: 'From', value: 'a reward somebody added to this pool' },
      ...liquidity,
    ],
    warnings: strangers.length ? [`STEQ does not list ${strangers.map(code).join(' and ')}. Anyone can pay out a token of their own here, so do not trust its name.`] : [],
    summary: (answer) => {
      const got = answer instanceof Map ? [...answer] : Object.entries(answer as Record<string, string | bigint>);
      return `Claimed ${list(got.map(([t, units]) => [String(t), BigInt(units as string | bigint)] as [string, bigint]).filter(([t, units]) => StrKey.isValidContract(t) && units > 0n))} from the Aquarius ${name} pool`;
    },
  });
}

// ---------- in words ----------

/** One line for an Aquarius call the vault authorizes, or null when it is none that STEQ knows. */
export function aquariusLine(c: Decoded, tok: (sac: string) => Asset | undefined, name: (addr: string) => string): { line: string; pool: string } | null {
  if (!AQUARIUS_ROUTERS.has(String(c.contract)) || !Array.isArray(c.args[1])) return null;
  const pair = (c.args[1] as unknown[]).map((t) => tok(String(t)));
  const label = pair.map((t, i) => t?.code ?? `${String((c.args[1] as unknown[])[i]).slice(0, 4)}…`).join('/');
  const amounts = (list: unknown) => (list as unknown[]).map((x, i) => `${pair[i] ? formatUnits(BigInt(x as bigint), pair[i]!.decimals) : String(x)} ${pair[i]?.code ?? 'units'}`).join(' and ');
  const pool = `the Aquarius ${label} pool`;
  if (c.fn === 'deposit' && c.args.length === 5) return { pool, line: `Aquarius: add at most ${amounts(c.args[3])} from ${name(String(c.args[0]))} to the ${label} pool, for at least ${String(c.args[4])} pool shares. What does not fit the pool's ratio comes back` };
  if (c.fn === 'withdraw' && c.args.length === 5) return { pool, line: `Aquarius: give back ${String(c.args[3])} shares of the ${label} pool, for at least ${amounts(c.args[4])}, paid to ${name(String(c.args[0]))}` };
  if (c.fn === 'claim' && c.args.length === 3) return { pool, line: `Aquarius: pay the AQUA earned in the ${label} pool to ${name(String(c.args[0]))}` };
  return null;
}
