// The history of a liquidity pool for its charts, read from the pool's own events, and how the liquidity of a
// concentrated pool is spread over the prices, read from its storage. No API and no server: Aquarius' pools
// report every trade and what they hold after it, and public nodes keep those events for seven days.
import { Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { scanEvents } from './wallet.mjs';
import { priceNow, sqrtOf } from './range-math.mjs';
import { tradeSize } from './pool-math.mjs';
import { SLOT } from './chart-math.mjs';
export * from './chart-math.mjs';

/** Ledgers per question: half a day, so that a day of one pool takes two questions at once. */
const PIECE = 8640;
const EVENTS = ['trade', 'update_reserves', 'pool_state'];

/**
 * What happened in a pool between two ledgers, oldest first. Each moment is one of
 *   { ledger, t, paid: [n, n], from }   a trade: how much of each token changed hands, and which one was paid in
 *   { ledger, t, reserves: [n, n] }     what the pool held afterwards
 *   { ledger, t, sqrt }                 the price of a concentrated pool afterwards
 * in smallest units, `t` in seconds. `lastLedger` and `complete`: see scanEvents.
 */
export async function poolMoments(server, state, range) {
  const topics = EVENTS.map((name) => [xdr.ScVal.scvSymbol(name).toXDR('base64'), ...(name === 'trade' ? ['**'] : [])]);
  const { events, ...rest } = await scanEvents(server, [{ type: 'contract', contractIds: [state.pool], topics }], { ...range, step: PIECE });
  return { moments: events.map((e) => readMoment(e, state)).filter(Boolean), ...rest };
}

function readMoment(ev, state) {
  try {
    const base = { ledger: Number(ev.ledger), t: Math.floor(Date.parse(ev.ledgerClosedAt) / 1000) };
    const name = scValToNative(ev.topic[0]);
    const value = scValToNative(ev.value);
    const numbers = value.slice(0, 2).map(Number);
    if (!numbers.every(Number.isFinite)) return null;
    if (name === 'pool_state') return state.kind === 'concentrated' && numbers[0] > 0 ? { ...base, sqrt: sqrtOf(value[0]) } : null;
    if (numbers.length !== 2) return null;
    if (name === 'update_reserves') return { ...base, reserves: numbers };
    const from = state.tokens.indexOf(String(scValToNative(ev.topic[1])));
    return name === 'trade' && from >= 0 ? { ...base, from, paid: from === 0 ? numbers : numbers.reverse() } : null;
  } catch {
    return null; // an event of another shape says nothing about the pool
  }
}

/** The price a moment leaves behind (what one of the first token is worth in the second), or null when it says nothing. */
function priceOf(m, state, decimals) {
  const scale = 10 ** (decimals[0] - decimals[1]);
  if (state.kind === 'concentrated') return m.sqrt ? priceNow(m, decimals) : null;
  if (state.kind === 'standard') return m.reserves?.every((r) => r > 0) ? (m.reserves[1] / m.reserves[0]) * scale : null;
  // a stable pool's price follows from its curve: what a trade got, with the fee taken off again
  if (!m.paid?.every((x) => x > 0)) return null;
  const kept = 1 - state.feeBps / 10_000;
  return (m.from === 0 ? m.paid[1] / (m.paid[0] * kept) : (m.paid[1] * kept) / m.paid[0]) * scale;
}

/**
 * How amounts are counted as one number: `anchor` is the token (0 or 1) whose own worth is known, `rate` what one of
 * it was worth at a time (in seconds), as a number or a function. The other token counts at the pool's price.
 * @typedef {{ anchor: 0 | 1, rate: number | ((t: number) => number) }} Measure
 */

/** @param {[number, number]} whole amounts in whole tokens @param {number} price first token in the second */
const inAnchor = (whole, price, anchor) => (anchor === 1 ? [whole[0] * price, whole[1]] : [whole[0], whole[1] / price]);

/**
 * Groups moments into slots of SLOT seconds, oldest first. A slot without anything is left out.
 * open, high, low, close: the price; volume: what was traded in it; value: what the pool held at its end (null while
 * that is not known); trades: how many.
 * @param {Measure} measure
 */
export function poolSlots(moments, state, decimals, measure) {
  const slots = [];
  const whole = (x) => x.map((n, i) => n / 10 ** decimals[i]);
  // the tokens of a stable pool are meant to be worth the same: that has to do while nobody trades
  let price = state.kind === 'stable' && !moments.some((m) => m.paid) ? 1 : null;
  let reserves = null;
  const rate = typeof measure.rate === 'function' ? measure.rate : () => measure.rate;
  for (const m of moments) {
    const before = price;
    price = priceOf(m, state, decimals) ?? price;
    if (m.reserves) reserves = whole(m.reserves);
    const t = Math.floor(m.t / SLOT) * SLOT;
    let s = slots[slots.length - 1];
    if (!s || s.t !== t) {
      const open = before ?? price;
      s = { t, open, high: open, low: open, close: open, volume: 0, value: null, trades: 0 };
      slots.push(s);
    }
    if (price !== null) {
      s.open ??= price;
      s.high = Math.max(s.high ?? price, price);
      s.low = Math.min(s.low ?? price, price);
      s.close = price;
    }
    if (m.paid) {
      // the size of a trade is what the anchor's side of it was worth
      const sides = inAnchor(whole(m.paid), s.open ?? m.paid[1] / m.paid[0], measure.anchor);
      s.volume += tradeSize(sides[measure.anchor], sides[1 - measure.anchor]) * rate(m.t);
      s.trades++;
    }
    if (reserves && price !== null) s.value = inAnchor(reserves, price, measure.anchor).reduce((a, b) => a + b) * rate(m.t);
  }
  return slots.filter((s) => s.close !== null);
}

/**
 * What one token was worth at any time, from the slots of a pool that trades it for a token with a known worth:
 * the last price before that time, or the first one there is.
 * @param {PoolSlot[]} slots @param {boolean} second the token is the pool's second one @param {number} rate of the other one
 */
export function rateFrom(slots, second, rate) {
  const at = (s) => (second ? 1 / s.close : s.close) * rate;
  return (t) => {
    let [low, high] = [0, slots.length - 1];
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (slots[mid].t <= t) low = mid;
      else high = mid - 1;
    }
    return at(slots[low]);
  };
}

// ---------- a concentrated pool's liquidity by price ----------

const CHUNK = 16; // ticks are kept in groups of 16
const WORD = 256; // and a bit for every group says whether it holds anything
const MAX_TICK = 887_272;

const entryKey = (pool, name, i) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: Address.fromString(pool).toScAddress(), key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), nativeToScVal(i, { type: 'i32' })]), durability: xdr.ContractDataDurability.persistent }),
  );
/** Entries of the pool's storage by their number: Map number → value. */
async function numbered(server, pool, name, numbers) {
  const found = new Map();
  for (let i = 0; i < numbers.length; i += 100) {
    const { entries } = await server.getLedgerEntries(...numbers.slice(i, i + 100).map((n) => entryKey(pool, name, n)));
    for (const e of entries ?? []) found.set(Number(scValToNative(e.val.contractData.key)[1]), scValToNative(e.val.contractData.val));
  }
  return found;
}

/**
 * How much liquidity works at each price of a concentrated pool: steps from one tick to the next where it changes,
 * lowest first. Steps without liquidity are left out.
 * @returns {Promise<{ from: number, to: number, liquidity: number }[]>}
 */
export async function poolDepth(server, { pool, spacing }) {
  const last = Math.floor(MAX_TICK / spacing / CHUNK / WORD) + 1;
  const words = await numbered(server, pool, 'ChunkBitmap', Array.from({ length: 2 * last + 1 }, (_, i) => i - last));
  const chunks = [...words].flatMap(([word, bits]) => Array.from({ length: WORD }, (_, bit) => ((BigInt(bits) >> BigInt(bit)) & 1n ? [word * WORD + bit] : [])).flat());
  const changes = [];
  for (const [chunk, ticks] of await numbered(server, pool, 'TickChunk', chunks)) {
    // [fees outside, fees outside, all liquidity that starts or ends here, by how much it changes going up]
    ticks.forEach(([, , , net], i) => BigInt(net) !== 0n && changes.push([(chunk * CHUNK + i) * spacing, BigInt(net)]));
  }
  changes.sort((a, b) => a[0] - b[0]);
  const steps = [];
  let liquidity = 0n;
  changes.forEach(([tick, net], i) => {
    liquidity += net;
    const next = changes[i + 1]?.[0];
    if (liquidity > 0n && next !== undefined) steps.push({ from: tick, to: next, liquidity: Number(liquidity) });
  });
  return steps;
}
