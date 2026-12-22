import { describe, expect, it } from 'vitest';
import { Address, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import * as ph from './pool-history.mjs';
import * as aq from './aquarius.mjs';

const contract = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
const [pool, XLM, USDC, other] = [1, 2, 3, 4].map(contract);
const addr = (a) => Address.fromString(a).toScVal();
const word = (w) => xdr.ScVal.scvSymbol(w);
const vec = (...v) => xdr.ScVal.scvVec(v);
const n = (v, type = 'u128') => nativeToScVal(BigInt(v), { type });
const i32 = (v) => nativeToScVal(v, { type: 'i32' });
const T0 = 1_797_940_800; // a full hour
const at = (sec) => new Date((T0 + sec) * 1000).toISOString();
const DEC = [7, 7];
const state = (kind, more) => ({ pool, kind, tokens: [XLM, USDC], feeBps: 30, ...more });
const units = (x) => Math.round(x * 1e7);
const trade = (sec, from, paid, got) => ({ ledger: sec, ledgerClosedAt: at(sec), topic: [word('trade'), addr(from), addr(from === XLM ? USDC : XLM), addr(other)], value: vec(n(units(paid)), n(units(got)), n(1)) });
const holds = (sec, a, b) => ({ ledger: sec, ledgerClosedAt: at(sec), topic: [word('update_reserves')], value: vec(n(units(a)), n(units(b))) });
const priced = (sec, sqrt) => ({ ledger: sec, ledgerClosedAt: at(sec), topic: [word('pool_state')], value: vec(nativeToScVal(BigInt(sqrt * 1024) * 2n ** 86n, { type: 'u256' }), i32(0), n(5)) });
const read = async (kind, events) => (await ph.poolMoments({ getEvents: async () => ({ events }) }, state(kind), { startLedger: 1, endLedger: 3000 })).moments;
const slots = async (kind, events, measure = { anchor: 1, rate: 1 }) => ph.poolSlots(await read(kind, events), state(kind), DEC, measure);

describe("a pool's history from its events", () => {
  it('follows the price of an ordinary pool through what it holds', async () => {
    const s = await slots('standard', [trade(10, XLM, 100, 10), holds(10, 1000, 100), trade(20, USDC, 60, 400), holds(20, 600, 120), holds(400, 500, 125)]);
    expect(s.map((x) => [x.t - T0, x.open, x.high, x.low, x.close, x.trades])).toEqual([[0, 0.1, 0.2, 0.1, 0.2, 2], [300, 0.2, 0.25, 0.2, 0.25, 0]]);
    expect(s[0].volume).toBeCloseTo(70, 9); // 10 USDC got, 60 USDC paid
    expect(s.map((x) => x.value)).toEqual([240, 250]); // both sides, in USDC
  });

  it('takes the price of a concentrated pool from the pool, and of a stable one from its trades', async () => {
    const c = await slots('concentrated', [trade(10, XLM, 100, 10), holds(10, 1000, 900), priced(10, 0.5), priced(320, 2)]);
    expect(c.map((x) => x.close)).toEqual([0.25, 4]);
    expect(c[0].value).toBe(1000 * 0.25 + 900);
    const stable = await slots('stable', [holds(5, 10, 10), trade(10, XLM, 100, 99.7), trade(20, USDC, 100, 99.7)]);
    expect(stable).toHaveLength(1);
    expect([stable[0].open, stable[0].close].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([1, 1]); // the fee of 0.3% is no price
  });

  it('counts in dollars through the token whose worth is known', async () => {
    const events = [trade(10, XLM, 100, 10), holds(10, 1000, 100)];
    expect((await slots('standard', events, { anchor: 1, rate: 0.99 }))[0]).toMatchObject({ volume: 9.9, value: 198 });
    expect((await slots('standard', events, { anchor: 0, rate: 1 }))[0]).toMatchObject({ volume: 100, value: 2000 });
    // or at what it was worth at that time
    const later = [trade(400, XLM, 100, 10), holds(400, 1100, 90)];
    expect((await slots('standard', [...events, ...later], { anchor: 1, rate: (t) => (t < T0 + 300 ? 2 : 3) })).map((x) => [x.volume, x.value])).toEqual([[20, 400], [30, 540]]);
    expect([['XLM', 'USDC'], ['PYUSD', 'USDC'], ['USDC', 'EURC'], ['AQUA', 'PYUSD'], ['XLM', 'AQUA']].map(aq.dollarSide)).toEqual([1, 1, 0, 1, null]);
  });

  it('does not take a pushed price for a large trade', async () => {
    // 4,900 dollars into a pool with 450, and out again in the same transaction
    const s = await slots('standard', [trade(5, XLM, 1, 1), holds(5, 420, 450), trade(10, USDC, 4_900, 385), holds(10, 35, 5_350), trade(10, XLM, 385, 4_890), holds(10, 420, 460), trade(20, USDC, 100, 80), holds(20, 340, 560)]);
    expect(s).toHaveLength(1);
    expect(s[0].volume).toBeCloseTo(1 + 385 * (450 / 420) * 2 + 100, 6);
    expect([aq.tradeSize(100, 51), aq.tradeSize(100, 49), aq.tradeSize(100, 900)]).toEqual([100, 49, 100]);
  });

  it('looks up what a token was worth at a time', () => {
    const s = [10, 20, 30].map((t, i) => ({ t, close: i + 1 }));
    expect([0, 10, 19, 20, 29, 30, 99].map(ph.rateFrom(s, false, 2))).toEqual([2, 2, 2, 4, 4, 6, 6]);
    expect([10, 25].map(ph.rateFrom(s, true, 1))).toEqual([1, 0.5]);
  });

  it('passes over events of another shape', async () => {
    const odd = [
      { ...trade(10, XLM, 1, 1), value: n(5) },
      { ...trade(10, XLM, 1, 1), topic: [word('trade'), addr(other)] },
      { ...holds(10, 1, 1), value: vec(n(1)) },
      { ...priced(10, 1), value: vec() },
    ];
    expect(await read('concentrated', odd)).toEqual([]);
    expect(await read('standard', [priced(10, 2)])).toEqual([]);
    expect(ph.poolSlots([], state('standard'), DEC, { anchor: 1, rate: 1 })).toEqual([]);
  });

  it('joins slots without losing a trade or an extreme, and turns prices round', async () => {
    const s = [0, 300, 900, 3600].map((t, i) => ({ t: T0 + t, open: i + 1, high: i + 2, low: i + 0.5, close: i + 1.5, volume: 10, value: i === 1 ? null : i, trades: 1 }));
    expect(ph.joinSlots(s, 3600)).toEqual([{ t: T0, open: 1, high: 4, low: 0.5, close: 3.5, volume: 30, value: 2, trades: 3 }, { ...s[3] }]);
    expect(s[0].high).toBe(2); // what went in stays as it is
    expect(ph.flipSlots([{ t: 0, open: 2, high: 4, low: 1, close: 2 }])).toEqual([{ t: 0, open: 0.5, high: 1, low: 0.25, close: 0.5 }]);
  });

  it('shows a zero for the time nobody traded', () => {
    const s = [{ t: T0 + 3900, open: 1, high: 1, low: 1, close: 1, volume: 7, value: 1, trades: 2 }];
    expect(ph.volumeBars(s, 3600, T0 - 10, T0 + 3 * 3600 - 1)).toEqual([0, 7, 0].map((volume, i) => ({ t: T0 + i * 3600, volume, trades: volume ? 2 : 0 })));
  });
});

describe('numbers in charts', () => {
  it('counts the zeros of a tiny price right', () => {
    const zeros = (text) => [...text.slice(3)].findIndex((c) => !'₀₁₂₃₄₅₆₇₈₉'.includes(c));
    /** 0.0₅1234 written out again */
    const read = (text) => Number(`0.${'0'.repeat(Number([...text.slice(3, 3 + zeros(text))].map((c) => '₀₁₂₃₄₅₆₇₈₉'.indexOf(c)).join('')))}${text.slice(3 + zeros(text))}`);
    expect([0.000001234, 0.000182, 0.00000246, 0.00001, 0.00000999996, 1.5e-12].map(ph.chartNumber)).toEqual(['0.0₅1234', '0.0₃182', '0.0₅246', '0.0₄1', '0.0₄1', '0.0₁₁15']);
    for (let i = 0, v = 0.00099; i < 300; i++, v *= 0.93) expect(read(ph.chartNumber(v)) / v).toBeCloseTo(1, 2);
  });
  it('keeps larger numbers short', () => {
    expect([0, 0.00123, 0.5, 12.345, 9_999, 45_207, 3_184_192, 2e9, -0.0000032].map(ph.chartNumber)).toEqual(['0', '0.00123', '0.5', '12.35', '9,999', '45.2K', '3.18M', '2.00B', '-0.0₅32']);
  });
});

describe('the liquidity of a concentrated pool by price', () => {
  const entry = (name, i, val) => ({ val: xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext: xdr.ExtensionPoint.fromXDR(Buffer.alloc(4)), contract: Address.fromString(pool).toScAddress(), key: vec(word(name), i32(i)), durability: xdr.ContractDataDurability.persistent, val })) });
  /** a pool with these changes of liquidity by tick, stored the way Aquarius does */
  const node = (net, spacing) => {
    const chunks = new Map();
    for (const [tick, change] of Object.entries(net)) {
      const slot = Number(tick) / spacing;
      const chunk = Math.floor(slot / 16);
      if (!chunks.has(chunk)) chunks.set(chunk, Array(16).fill(0));
      chunks.get(chunk)[slot - chunk * 16] = change;
    }
    const words = new Map();
    for (const c of chunks.keys()) words.set(Math.floor(c / 256), (words.get(Math.floor(c / 256)) ?? 0n) | (1n << BigInt(c - Math.floor(c / 256) * 256)));
    return {
      getLedgerEntries: async (...keys) => ({
        entries: keys.flatMap((k) => {
          const [name, i] = scValToNative(k.value.key);
          if (name === 'ChunkBitmap' && words.has(i)) return [entry(name, i, nativeToScVal(words.get(i), { type: 'u256' }))];
          if (name === 'TickChunk' && chunks.has(i)) return [entry(name, i, vec(...chunks.get(i).map((c) => vec(n(0, 'u256'), n(0, 'u256'), n(Math.abs(c)), n(c, 'i128')))))];
          return [];
        }),
      }),
    };
  };

  it('adds up the ranges that cover each price', async () => {
    // -28920 to 600 with 5, -600 to 600 with 20, the full range with 1, and one range on its own far above
    const net = { [-887_260]: 1, [-28_920]: 5, [-600]: 20, 600: -25, 40_000: 7, 40_020: -7, 887_260: -1 };
    expect(await ph.poolDepth(node(net, 20), { pool, spacing: 20 })).toEqual([
      { from: -887_260, to: -28_920, liquidity: 1 },
      { from: -28_920, to: -600, liquidity: 6 },
      { from: -600, to: 600, liquidity: 26 },
      { from: 600, to: 40_000, liquidity: 1 },
      { from: 40_000, to: 40_020, liquidity: 8 },
      { from: 40_020, to: 887_260, liquidity: 1 },
    ]);
    expect(await ph.poolDepth(node({}, 60), { pool, spacing: 60 })).toEqual([]);
    expect(await ph.poolDepth(node({ [-60]: 5, 0: -5, 120: 5, 180: -5 }, 60), { pool, spacing: 60 })).toEqual([{ from: -60, to: 0, liquidity: 5 }, { from: 120, to: 180, liquidity: 5 }]);
  });

  it('cuts the depth into equal bars with the average of each', () => {
    const steps = [{ from: -100, to: 5, liquidity: 10 }, { from: 5, to: 10, liquidity: 30 }, { from: 20, to: 500, liquidity: 4 }];
    expect(ph.depthBars(steps, 0, 40, 4).map((b) => [b.from, b.to, b.liquidity])).toEqual([[0, 10, 20], [10, 20, 0], [20, 30, 4], [30, 40, 4]]);
    expect(ph.depthBars([], 0, 10, 2).map((b) => b.liquidity)).toEqual([0, 0]);
    expect(ph.depthBars(steps, 1_000, 2_000, 2).map((b) => b.liquidity)).toEqual([0, 0]);
  });
});
