// Aquarius (aqua.network) liquidity pools, used straight from the vault.
//
// Aquarius is a separate protocol and STEQ puts no contract of its own in between. Every deposit and every
// withdrawal goes to the Aquarius router and is authorized by the vault with ML-DSA-87. That authorization is
// exact: the two payments into the pool, or the pool shares that are given back. What the pool answers can
// still move with the price, and the minimum in the same call bounds it.
//
// Aquarius has three kinds of pools. The ordinary two-token pool (volatile) and the stable pool, for two tokens
// worth the same, give pool shares, and trading fees make each share grow. In a concentrated pool a deposit works
// only between two prices the owner chose: there are no shares, the pool keeps a position per owner and range, and
// its trading fees are paid out by a claim or together with a withdrawal. Such positions are managed by calls to
// the pool itself, everything else goes through the router.
//
// Function signatures and authorization trees: docs.aqua.network/developers/reference
import { Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { launchBalances, nftCall, readCall, scanEvents } from './wallet.mjs';
import { matchesExpectedCalls } from './steq-core.mjs';
import { priceNow, sqrtOf } from './range-math.mjs';
export { atLeast, matchingAmounts, mostAmounts, shareAmounts, tradeSize } from './pool-math.mjs';
export * from './range-math.mjs';

/** The Aquarius router and its reward token (AQUA). From docs.aqua.network, "Addresses & networks". */
export const AQUARIUS = {
  testnet: { router: 'CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD', aqua: 'CDNVQW44C3HALYNVQ4SOBXY5EWYTGVYXX6JPESOLQDABJI5FC5LTRRUE' },
  mainnet: { router: 'CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK', aqua: 'CAUIKL3IYGMERDRUN6YSCLWVAKIFG5Q4YJHUKM4S4NJZQIA3BAS6OJPK' },
};

/** What Aquarius' own error numbers mean (docs.aqua.network, "Error codes"). */
export const AQUARIUS_ERRORS = {
  205: 'Aquarius has paused deposits into this pool',
  207: 'Aquarius has paused claims for this pool; try again later',
  301: 'Aquarius does not have this pool any more',
  2006: 'the pool moved beyond your slippage limit; review it again',
  2018: 'that is too little for this pool',
  2019: 'not enough balance in the vault',
  2107: 'that price range goes beyond what the pool can hold',
  2118: 'you have nothing in this price range',
  2119: 'Aquarius allows at most 20 price ranges per pool and wallet',
  2139: 'Aquarius has paused these rewards; try again later',
};

// Tokens meant to be worth the same. Anyone can open a "stable" pool for any two tokens, and one for two that are
// not worth the same (there is one for BTC and XLM) drains whoever adds to it.
const SAME_WORTH = [
  ['USDC', 'USDT0', 'PYUSD', 'USDGLO', 'USDx', 'yUSDC'],
  ['XLM', 'yXLM'],
  ['BTC', 'SolvBTC'],
];
/** Which of a pool's tokens is worth a dollar: its place (0 or 1), or null when neither is. */
export const dollarSide = (codes) => {
  const best = SAME_WORTH[0].find((code) => codes.includes(code));
  return best ? codes.indexOf(best) : null;
};
/** May these two tokens (by the codes STEQ lists them under) be in a stable pool together? */
export const worthTheSame = (a, b) => SAME_WORTH.some((group) => group.includes(a) && group.includes(b));

const addr = (a) => Address.fromString(a).toScVal();
const u128 = (n) => nativeToScVal(BigInt(n), { type: 'u128' });
const i32 = (n) => nativeToScVal(n, { type: 'i32' });
const vec = (items) => xdr.ScVal.scvVec(items);
/** The 32 bytes of a pool id, however the SDK hands them over: as bytes, or as the text of an object key. */
const idHex = (k) => bytesToHex(k instanceof Uint8Array ? Uint8Array.from(k) : Uint8Array.from(String(k).split(',').map(Number)));

const PAGE = 25; // token pairs per question
const PARALLEL = 4;

/**
 * Every pool the router has for two tokens of `listed` (a Set of token contracts).
 * @returns {Promise<{pool: string, id: string, tokens: [string, string]}[]>}
 */
export async function findPools(server, cfg, listed) {
  const { router } = AQUARIUS[cfg.name];
  const count = Number((await readCall(server, cfg, router, 'get_tokens_sets_count')) ?? NaN);
  if (!Number.isInteger(count)) throw new Error('Aquarius did not answer; try again in a moment');
  const starts = Array.from({ length: Math.ceil(count / PAGE) }, (_, i) => i * PAGE);
  const found = [];
  for (let i = 0; i < starts.length; i += PARALLEL) {
    const pages = await Promise.all(starts.slice(i, i + PARALLEL).map((from) => readCall(server, cfg, router, 'get_pools_for_tokens_range', [u128(from), u128(Math.min(count, from + PAGE))])));
    if (pages.some((p) => !Array.isArray(p))) throw new Error('Aquarius did not answer; try again in a moment'); // a short list must not pass for the whole one
    for (const [tokens, pools] of pages.flat()) {
      const pair = tokens.map(String);
      if (pair.length !== 2 || !pair.every((t) => listed.has(t))) continue;
      for (const [id, pool] of pairsOf(pools)) found.push({ pool: String(pool), id: idHex(id), tokens: pair });
    }
  }
  return found;
}

// the parts of a pool's own storage that are read; anything else in there is not even decoded
const FIELDS = new Set([
  'Router', 'TokenA', 'TokenB', 'ReserveA', 'ReserveB', 'FeeFraction', // an ordinary pool
  'Tokens', 'Reserves', 'Fee', 'FutureA', // a stable pool
  'Token0', 'Token1', 'Reserve0', 'Reserve1', 'Slot0', 'TickSpacing', // a concentrated pool, with 'Fee'
  'Liquidity', 'LiquidityActiveBoosted', 'TotalRawLiquidity', 'RewardTokenRegistry', 'ClaimKilled',
  'TokenShare', 'TotalShares', 'ProtocolFeeFraction', 'EmergencyMode', 'IsKilledDeposit', 'IsKilledClaim',
  'PoolRewardConfig', 'WorkingSupply', 'RewardGaugesMap',
]);
/** The named values of a contract's own storage, only those in `names`. */
function storageOf(storage, names) {
  const s = {};
  for (const e of storage ?? []) {
    const key = scValToNative(e.key);
    const name = Array.isArray(key) ? key[0] : key;
    if (typeof name === 'string' && names.has(name)) s[name] = scValToNative(e.val);
  }
  return s;
}
const pairsOf = (map) => (map instanceof Map ? [...map] : Object.entries(map ?? {}));

/** A pool's state from its contract storage, or null when it is not a pool STEQ supports (or not Aquarius' own). */
export function readPool({ pool, id, tokens }, storage, router, nowSec = Math.floor(Date.now() / 1000)) {
  const s = storageOf(storage, FIELDS);
  if (String(s.Router) !== router) return null;
  if (s.Slot0 !== undefined) return readConcentrated({ pool, id, tokens }, s);
  if (!s.TokenShare || s.TotalShares === undefined) return null;
  const standard = s.ReserveA !== undefined && s.ReserveB !== undefined && s.FeeFraction !== undefined;
  const stable = Array.isArray(s.Reserves) && s.Reserves.length === 2 && s.FutureA !== undefined && s.Fee !== undefined;
  if (standard === stable) return null;
  const own = (standard ? [s.TokenA, s.TokenB] : s.Tokens).map(String);
  if (own.length !== 2 || own[0] !== tokens[0] || own[1] !== tokens[1]) return null;
  const reward = s.PoolRewardConfig;
  return {
    pool,
    id,
    tokens,
    kind: standard ? 'standard' : 'stable',
    /** hundredths of a percent of every trade, and how much of that the liquidity keeps (the rest is Aquarius') */
    feeBps: Number(standard ? s.FeeFraction : s.Fee),
    keepsBps: 10_000 - Number(s.ProtocolFeeFraction ?? 0),
    reserves: (standard ? [s.ReserveA, s.ReserveB] : s.Reserves).map(BigInt),
    shares: BigInt(s.TotalShares),
    shareToken: String(s.TokenShare),
    paused: Boolean(s.IsKilledDeposit),
    claimPaused: Boolean(s.IsKilledClaim),
    emergency: Boolean(s.EmergencyMode),
    /** AQUA units per second for the whole pool, and the shares they are split over (some count more than once) */
    rewardRate: reward && Number(reward.expired_at) > nowSec ? BigInt(reward.tps) : 0n,
    rewardShares: BigInt(s.WorkingSupply ?? 0),
    /** contracts that pay out other tokens, see poolExtras */
    gauges: pairsOf(s.RewardGaugesMap).map(([token, gauge]) => ({ token: String(token), gauge: String(gauge) })),
  };
}

function readConcentrated({ pool, id, tokens }, s) {
  const spacing = Number(s.TickSpacing);
  if (String(s.Token0) !== tokens[0] || String(s.Token1) !== tokens[1] || !(spacing > 0) || s.Fee === undefined || s.Liquidity === undefined) return null;
  return {
    pool,
    id,
    tokens,
    kind: 'concentrated',
    feeBps: Number(s.Fee),
    keepsBps: 10_000 - Number(s.ProtocolFeeFraction ?? 0),
    reserves: [s.Reserve0, s.Reserve1].map((r) => BigInt(r ?? 0)),
    /** all liquidity in the pool, also what is out of range */
    shares: BigInt(s.TotalRawLiquidity ?? s.Liquidity),
    /** the liquidity that covers the price right now: only this earns */
    active: BigInt(s.Liquidity),
    sqrt: sqrtOf(s.Slot0.sqrt_price_x96),
    tick: Number(s.Slot0.tick),
    spacing,
    paused: Boolean(s.IsKilledDeposit),
    claimPaused: Boolean(s.ClaimKilled),
    emergency: Boolean(s.EmergencyMode),
    rewardRate: 0n, // kept in an entry of its own, see poolStates
    rewardShares: BigInt(s.LiquidityActiveBoosted ?? s.Liquidity),
    gauges: [],
    rewardTokens: (s.RewardTokenRegistry ?? []).map(String),
    extras: [],
  };
}

/** What a concentrated pool pays now, per reward token: units per second, until when. AQUA is one of them. */
export function readRangeRewards(value, rewardTokens, nowSec) {
  const [perToken] = Array.isArray(value) ? value : [];
  return (Array.isArray(perToken) ? perToken : []).flatMap((entry, i) => {
    const now = (Array.isArray(entry?.[3]) ? entry[3] : []).find(([start, end, rate]) => Number(start) <= nowSec && nowSec < Number(end) && BigInt(rate) > 0n);
    return now && rewardTokens[i] ? [{ token: rewardTokens[i], rate: BigInt(now[2]), until: Number(now[1]) }] : [];
  });
}

const dataKey = (contract, key) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));

/** The storage of many contracts at once: Map address → storage. */
async function storages(server, contracts) {
  const found = new Map();
  for (let i = 0; i < contracts.length; i += 100) {
    const { entries } = await server.getLedgerEntries(...contracts.slice(i, i + 100).map((c) => dataKey(c, xdr.ScVal.scvLedgerKeyContractInstance())));
    for (const e of entries ?? []) found.set(Address.fromScAddress(e.val.contractData.contract).toString(), e.val.contractData.val.instance?.storage);
  }
  return found;
}

/** The state of many pools at once, straight from the ledger. Pools that cannot be read are left out. */
export async function poolStates(server, cfg, pools) {
  const { router, aqua } = AQUARIUS[cfg.name];
  const storage = await storages(server, pools.map((p) => p.pool));
  const states = pools.map((p) => (storage.has(p.pool) ? readPool(p, storage.get(p.pool), router) : null)).filter(Boolean);
  const byPool = new Map(states.filter((s) => s.kind === 'concentrated').map((s) => [s.pool, s]));
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [pool, value] of await poolEntries(server, [...byPool.keys()], xdr.ScVal.scvSymbol('RewardGlobalStatePacked'))) {
    const s = byPool.get(pool);
    const paid = readRangeRewards(value, s.rewardTokens, nowSec);
    s.rewardRate = paid.find((r) => r.token === aqua)?.rate ?? 0n;
    s.extras = paid.filter((r) => r.token !== aqua);
  }
  return states;
}

/** The same single entry, named by `words`, of many pools: Map pool → value. Pools without it are left out. */
async function poolEntries(server, pools, ...words) {
  const found = new Map();
  for (let i = 0; i < pools.length; i += 100) {
    const { entries } = await server.getLedgerEntries(...pools.slice(i, i + 100).map((p) => dataKey(p, vec(words))));
    for (const e of entries ?? []) found.set(Address.fromScAddress(e.val.contractData.contract).toString(), scValToNative(e.val.contractData.val));
  }
  return found;
}

/**
 * What these pools pay on top of AQUA right now, because somebody (often the project behind a token) added it: units
 * per second for the whole pool and until when (seconds).
 * @returns {Promise<Map<string, { token: string, rate: bigint, until: number }[]>>} by pool, only the ones that pay
 */
export async function poolExtras(server, states, nowSec = Math.floor(Date.now() / 1000)) {
  const gauges = await storages(server, states.flatMap((s) => s.gauges.map((g) => g.gauge)));
  const extras = new Map();
  for (const s of states) {
    const paying = s.gauges.flatMap(({ token, gauge }) => {
      const { RewardConfigs: configs } = storageOf(gauges.get(gauge), new Set(['RewardConfigs']));
      const now = (Array.isArray(configs) ? configs : []).find((c) => Number(c.start_at) <= nowSec && nowSec < Number(c.expired_at) && BigInt(c.tps) > 0n);
      return now ? [{ token, rate: BigInt(now.tps), until: Number(now.expired_at) }] : [];
    });
    paying.push(...(s.extras ?? []));
    if (paying.length) extras.set(s.pool, paying);
  }
  return extras;
}

/**
 * What `holder` has in each of these pools: pool shares, or in a concentrated pool its price ranges with their
 * liquidity. `rewards`: the pool keeps a reward account for it. Pools it was never in are left out.
 * @returns {Promise<Map<string, { shares: bigint, rewards: boolean, ranges?: { range: [number, number], liquidity: bigint }[] }>>}
 */
export async function poolPositions(server, cfg, states, holder) {
  const [ranged, shared] = [true, false].map((want) => states.filter((s) => (s.kind === 'concentrated') === want));
  const who = addr(holder);
  const word = (w) => xdr.ScVal.scvSymbol(w);
  const [shares, accounts, users, rangeAccounts] = await Promise.all([
    shared.length ? launchBalances(server, shared.map((s) => s.shareToken), holder) : {},
    poolEntries(server, shared.map((s) => s.pool), word('UserRewardData'), who),
    poolEntries(server, ranged.map((s) => s.pool), word('User'), who),
    poolEntries(server, ranged.map((s) => s.pool), word('UserRewardState'), who),
  ]);
  const found = new Map(shared.filter((s) => shares[s.shareToken] > 0n || accounts.has(s.pool)).map((s) => [s.pool, { shares: shares[s.shareToken] ?? 0n, rewards: accounts.has(s.pool) }]));
  await Promise.all(
    ranged
      .filter((s) => users.has(s.pool))
      .map(async (s) => {
        const ranges = await rangesOf(server, cfg, s, holder);
        found.set(s.pool, { shares: ranges.reduce((sum, r) => sum + r.liquidity, 0n), rewards: rangeAccounts.has(s.pool), ranges });
      }),
  );
  return found;
}

async function rangesOf(server, cfg, state, holder) {
  const all = await readCall(server, cfg, state.pool, 'get_user_position_snapshot', [addr(holder)]);
  if (!all) throw new Error('Aquarius did not answer; try again in a moment');
  const ranges = all.ranges.map((r) => [Number(r.tick_lower), Number(r.tick_upper)]);
  if (ranges.length === 1) return [{ range: ranges[0], liquidity: BigInt(all.raw_liquidity) }];
  return Promise.all(
    ranges.map(async (range) => {
      const position = await readCall(server, cfg, state.pool, 'get_position', [addr(holder), ...range.map(i32)]);
      if (!position) throw new Error('Aquarius did not answer; try again in a moment');
      return { range, liquidity: BigInt(position.liquidity) };
    }),
  );
}

/** The trading fees a range has earned and not been paid yet, in both tokens. */
export async function rangeFees(server, cfg, state, holder, range) {
  const fees = await readCall(server, cfg, state.pool, 'get_position_fees', [addr(holder), ...range.map(i32)]);
  return (fees ?? [0n, 0n]).map(BigInt);
}

/** What a pool owes `holder` right now: AQUA from Aquarius, and other tokens from incentives somebody added. */
export async function poolRewards(server, cfg, state, holder) {
  const [aqua, extra] = await Promise.all([
    readCall(server, cfg, state.pool, 'get_user_reward', [addr(holder)]),
    readCall(server, cfg, state.pool, 'gauges_get_reward_info', [addr(holder)]),
  ]);
  return {
    aqua: BigInt(aqua ?? 0),
    extra: pairsOf(extra).map(([token, info]) => ({ token: String(token), units: BigInt((info instanceof Map ? info.get('user_reward') : info?.user_reward) ?? 0) })).filter((x) => x.units > 0n),
  };
}

/** The pool's own answer to how many shares a deposit gives. */
export async function estimateDeposit(server, cfg, state, amounts) {
  return BigInt((await readCall(server, cfg, state.pool, 'estimate_deposit', [vec(amounts.map(u128))])) ?? 0);
}

/** The pool's own answer to what a deposit into a range takes, and the liquidity it gives. */
export async function estimateRangeDeposit(server, cfg, state, range, amounts) {
  const [spent, liquidity] = (await readCall(server, cfg, state.pool, 'estimate_deposit_position', [...range.map(i32), vec(amounts.map(u128))])) ?? [[0n, 0n], 0n];
  return { spent: spent.map(BigInt), liquidity: BigInt(liquidity) };
}

/** The pool's own answer to what taking `liquidity` out of a range pays: the tokens and all fees of that range. */
export async function estimateRangeWithdraw(server, cfg, state, holder, range, liquidity) {
  const paid = await readCall(server, cfg, state.pool, 'estimate_withdraw_position', [addr(holder), ...range.map(i32), u128(liquidity)]);
  if (!paid) throw new Error('Aquarius did not answer; try again in a moment');
  return paid.map(BigInt);
}

const whole = (units, decimals) => Number(units) / 10 ** decimals;
/** Does the pool hold anything? Whoever adds to an empty one sets its price, which STEQ leaves to others. */
export const alive = ({ reserves, shares }) => shares > 0n && reserves.every((r) => r > 0n);

/** What one token of the first kind is worth in the second, in this pool. In a stable pool both count as the same. */
export function poolPrice(state, decimals) {
  if (state.kind === 'stable') return 1;
  const d = state.tokens.map((t) => decimals.get(t));
  return state.kind === 'concentrated' ? priceNow(state, d) : whole(state.reserves[1], d[1]) / whole(state.reserves[0], d[0]);
}

/**
 * Dollar prices per token contract: the ones in `known` (from an oracle), and for every other token the price in
 * the deepest pool it shares with a priced one.
 * @param {Record<string, number>} known @param {Map<string, number>} decimals per token contract
 */
export function pricesFromPools(states, known, decimals) {
  const usd = { ...known };
  for (;;) {
    let best = null;
    for (const s of states.filter(alive)) {
      const i = usd[s.tokens[0]] === undefined ? 1 : 0;
      if (usd[s.tokens[i]] === undefined || usd[s.tokens[1 - i]] !== undefined) continue;
      const depth = whole(s.reserves[i], decimals.get(s.tokens[i])) * usd[s.tokens[i]];
      if (!best || depth > best.depth) best = { s, i, depth };
    }
    if (!best) return usd;
    const { s, i } = best;
    const price = poolPrice(s, decimals);
    usd[s.tokens[1 - i]] = i === 0 ? usd[s.tokens[0]] / price : usd[s.tokens[1]] * price;
  }
}

/** What amounts of a pool's two tokens are worth in dollars, or null when a price is missing. */
export function usdOf(state, amounts, usd, decimals) {
  if (state.tokens.some((t) => usd[t] === undefined)) return null;
  return amounts.reduce((sum, units, i) => sum + whole(units, decimals.get(state.tokens[i])) * usd[state.tokens[i]], 0);
}

/**
 * How far a pool's price is from these prices, in percent, or null when one is missing (or for a stable pool).
 * Traders put a pool that is far off right again, and whoever has just added to it pays for that.
 */
export function offMarket(state, usd, decimals) {
  if (state.kind === 'stable' || !alive(state) || state.tokens.some((t) => usd[t] === undefined)) return null;
  const [a, b] = [usd[state.tokens[0]], usd[state.tokens[1]] * poolPrice(state, decimals)];
  return (Math.max(a, b) / Math.min(a, b) - 1) * 100;
}

const YEAR = 365 * 86_400;
/**
 * What rewards of `rate` units per second bring per year, in percent of the liquidity, without the boost ICE holders
 * get. In a concentrated pool: on average over everything in it, although only what is in range earns.
 */
export function rewardsPerYear(state, valueUsd, { rate, usd, decimals = 7 }) {
  if (!(valueUsd > 0) || !(usd > 0) || rate <= 0n || state.rewardShares <= 0n) return null;
  const perYear = whole(rate, decimals) * YEAR * usd * (Number(state.active ?? state.shares) / Number(state.rewardShares));
  return (perYear / valueUsd) * 100;
}

/** What trading fees add per year at the pace of `volumeUsd` traded in `seconds`, in percent of the liquidity. */
export function feesPerYear(state, valueUsd, volumeUsd, seconds) {
  if (!(valueUsd > 0) || !(seconds > 0)) return null;
  const kept = volumeUsd * (state.feeBps / 10_000) * (state.keepsBps / 10_000);
  return ((kept * (YEAR / seconds)) / valueUsd) * 100;
}

/**
 * Waits until the ledger is safely past `ledger`, the one of the last deposit, withdrawal or claim. A pool books
 * rewards each time, and in that same ledger there is nothing new to book yet: a call simulated right then would
 * leave out an entry it has to write a moment later, and the network would refuse it.
 */
export async function pastLedger(server, ledger) {
  for (let i = 0; i < 20 && Number((await server.getLatestLedger()).sequence) < ledger + 2; i++) await new Promise((r) => setTimeout(r, 1000));
}

/** The calls the vault makes: through the router, or to the pool itself (the ones that do not name the router). */
export const aquariusCalls = {
  deposit: (router, { vault, state, amounts, minShares }) => nftCall(router, 'deposit', [addr(vault), vec(state.tokens.map(addr)), xdr.ScVal.scvBytes(hexToBytes(state.id)), vec(amounts.map(u128)), u128(minShares)]),
  withdraw: (router, { vault, state, shares, minAmounts }) => nftCall(router, 'withdraw', [addr(vault), vec(state.tokens.map(addr)), xdr.ScVal.scvBytes(hexToBytes(state.id)), u128(shares), vec(minAmounts.map(u128))]),
  claim: (router, { vault, state }) => nftCall(router, 'claim', [addr(vault), vec(state.tokens.map(addr)), xdr.ScVal.scvBytes(hexToBytes(state.id))]),
  claimExtra: (_router, { vault, state }) => nftCall(state.pool, 'gauges_claim', [addr(vault)]),
  // concentrated pools: `range` is [lower tick, upper tick]
  depositRange: (_router, { vault, state, range, amounts, minLiquidity }) => nftCall(state.pool, 'deposit_position', [addr(vault), ...range.map(i32), vec(amounts.map(u128)), u128(minLiquidity)]),
  withdrawRange: (_router, { vault, state, range, liquidity, minAmounts }) => nftCall(state.pool, 'withdraw_position', [addr(vault), ...range.map(i32), u128(liquidity), vec(minAmounts.map(u128))]),
  claimFees: (_router, { vault, state, range }) => nftCall(state.pool, 'claim_position_fees', [addr(vault), ...range.map(i32)]),
};

/** What the vault must be asked to authorize for each of those calls: this, and nothing else. */
const expected = {
  deposit: (router, { vault, state, amounts, minShares }) => ({
    contract: router,
    fn: 'deposit',
    args: [vault, state.tokens, state.id, amounts, minShares],
    subs: [{ contract: state.pool, fn: 'deposit', args: [vault, amounts, minShares], subs: amounts.map((units, i) => ({ contract: state.tokens[i], fn: 'transfer', args: [vault, state.pool, units] })) }],
  }),
  withdraw: (router, { vault, state, shares, minAmounts }) => ({
    contract: router,
    fn: 'withdraw',
    args: [vault, state.tokens, state.id, shares, minAmounts],
    subs: [{ contract: state.pool, fn: 'withdraw', args: [vault, shares, minAmounts], subs: [{ contract: state.shareToken, fn: 'burn', args: [vault, shares] }] }],
  }),
  claim: (router, { vault, state }) => ({ contract: router, fn: 'claim', args: [vault, state.tokens, state.id], subs: [{ contract: state.pool, fn: 'claim', args: [vault] }] }),
  claimExtra: (_router, { vault, state }) => ({ contract: state.pool, fn: 'gauges_claim', args: [vault] }),
  depositRange: (_router, { vault, state, range, amounts, minLiquidity }) => ({
    contract: state.pool,
    fn: 'deposit_position',
    args: [vault, ...range, amounts, minLiquidity],
    // a range above or below the price takes one token only
    subs: amounts.flatMap((units, i) => (units > 0n ? [{ contract: state.tokens[i], fn: 'transfer', args: [vault, state.pool, units] }] : [])),
  }),
  withdrawRange: (_router, { vault, state, range, liquidity, minAmounts }) => ({ contract: state.pool, fn: 'withdraw_position', args: [vault, ...range, liquidity, minAmounts] }),
  claimFees: (_router, { vault, state, range }) => ({ contract: state.pool, fn: 'claim_position_fees', args: [vault, ...range] }),
};

/** True only if the simulated calls are exactly the one the user reviewed. */
export function isExactly(action, router, params, calls) {
  // pool ids come back as bytes: compared as hex
  const plain = (c) => ({ ...c, args: c.args.map((a) => (a instanceof Uint8Array ? bytesToHex(Uint8Array.from(a)) : a)), subs: c.subs.map(plain) });
  return matchesExpectedCalls(calls.map(plain), [expected[action](router, params)]);
}

/** Node limits: five contracts per event filter, five filters per question. */
export const TRADES_AT_ONCE = 25;

/**
 * The trades of up to 25 pools between two ledgers, from the pools' events: how many, and how much of each token was
 * paid in. `lastLedger` is how far the nodes got: before `endLedger` when they gave up on the way.
 * With `sizeOf(state, amounts, i)`, amounts in smallest units and `i` the token that was paid in, the sizes are added
 * up as well.
 * @returns {Promise<{ byPool: Map<string, { trades: number, paidIn: [bigint, bigint], size: number }>, lastLedger: number }>}
 */
export async function poolTrades(server, states, { startLedger, endLedger }, sizeOf = () => 0) {
  const pools = states.slice(0, TRADES_AT_ONCE);
  const trade = xdr.ScVal.scvSymbol('trade').toXDR('base64');
  const filters = [];
  for (let i = 0; i < pools.length; i += 5) filters.push({ type: 'contract', contractIds: pools.slice(i, i + 5).map((s) => s.pool), topics: [[trade, '**']] });
  const byPool = new Map(pools.map((s) => [s.pool, { trades: 0, paidIn: [0n, 0n], size: 0 }]));
  const stateOf = new Map(pools.map((s) => [s.pool, s]));
  const { events, lastLedger } = await scanEvents(server, filters, { startLedger, endLedger });
  for (const ev of events) {
    const pool = String(ev.contractId);
    try {
      const state = stateOf.get(pool);
      const i = state.tokens.indexOf(String(scValToNative(ev.topic[1])));
      const [units, got] = scValToNative(ev.value).map(BigInt);
      if (i < 0) continue;
      const seen = byPool.get(pool);
      seen.paidIn[i] += units;
      seen.size += sizeOf(state, i === 0 ? [units, got] : [got, units], i);
      seen.trades++;
    } catch {
      /* an event of another shape is no trade */
    }
  }
  return { byPool, lastLedger };
}
