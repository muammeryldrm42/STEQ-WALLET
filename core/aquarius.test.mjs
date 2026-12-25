import { describe, expect, it, vi } from 'vitest';
import { Address, Keypair, Networks, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import * as aq from './aquarius.mjs';
import { AQUARIUS_ROUTER, prepareDappCall } from './wallet.mjs';

const cfg = { name: 'testnet', passphrase: Networks.TESTNET };
const contract = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
const [vault, XLM, USDC, EURC, FOO, pool, otherPool, shareToken, gauge] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(contract);
const { router } = aq.AQUARIUS.testnet;
const id = 'ab'.repeat(32);
const now = 1_800_000_000;

const word = (w) => xdr.ScVal.scvSymbol(w);
const addr = (a) => Address.fromString(a).toScVal();
const u128 = (n) => nativeToScVal(BigInt(n), { type: 'u128' });
const vec = (items) => xdr.ScVal.scvVec(items);
const bytes = (hex) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
const struct = (fields) => xdr.ScVal.scvMap(Object.entries(fields).map(([k, val]) => new xdr.ScMapEntry({ key: word(k), val })));
const map = (pairs) => xdr.ScVal.scvMap(pairs.map(([key, val]) => new xdr.ScMapEntry({ key, val })));
/** A contract's storage as the ledger holds it: every key is a one-word enum. */
const storage = (fields) => Object.entries(fields).map(([k, val]) => ({ key: vec([word(k)]), val }));
const config = (tps, expired) => struct({ expired_at: nativeToScVal(BigInt(expired), { type: 'u64' }), tps: u128(tps) });

const shared = { Router: addr(router), TokenShare: addr(shareToken), TotalShares: u128(1_000n), ProtocolFeeFraction: nativeToScVal(5000, { type: 'u32' }), PoolRewardConfig: config(40n, now + 60), WorkingSupply: u128(500n) };
const standard = { ...shared, TokenA: addr(XLM), TokenB: addr(USDC), ReserveA: u128(9_000n), ReserveB: u128(1_000n), FeeFraction: nativeToScVal(30, { type: 'u32' }) };
const stable = { ...shared, Tokens: vec([addr(XLM), addr(USDC)]), Reserves: vec([u128(5n), u128(6n)]), Fee: nativeToScVal(10, { type: 'u32' }), FutureA: u128(100n) };
const i32 = (n) => nativeToScVal(n, { type: 'i32' });
const u64 = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
const slot0 = struct({ sqrt_price_x96: nativeToScVal(2n ** 96n, { type: 'u256' }), tick: i32(0) });
const concentrated = {
  Router: addr(router), Token0: addr(XLM), Token1: addr(USDC), Reserve0: u128(900n), Reserve1: u128(800n), Fee: nativeToScVal(30, { type: 'u32' }), Slot0: slot0, TickSpacing: i32(60),
  Liquidity: u128(5_000n), LiquidityActiveBoosted: u128(6_000n), TotalRawLiquidity: u128(9_000n), ProtocolFeeFraction: nativeToScVal(5000, { type: 'u32' }), RewardTokenRegistry: vec([addr(aq.AQUARIUS.testnet.aqua), addr(FOO)]),
};
const ref = { pool, id, tokens: [XLM, USDC] };
const read = (fields, r = ref) => aq.readPool(r, storage(fields), router, now);

/** A node with these contracts' own storage, and these single entries: [contract, key, value]. */
function node(instances = {}, entries = []) {
  const text = (c, key) => `${c}:${key.toXdr('base64')}`;
  const held = new Map(entries.map(([c, key, val]) => [text(c, key), val]));
  return {
    asked: 0,
    async getLedgerEntries(...keys) {
      this.asked++;
      return {
        entries: keys.flatMap((k) => {
          const { contract: c, key } = k.contractData;
          const who = Address.fromScAddress(c).toString();
          const own = key.type === 'scvLedgerKeyContractInstance' ? instances[who] && { instance: { storage: storage(instances[who]) } } : held.get(text(who, key));
          return own ? [{ key: k, val: { contractData: { contract: c, val: own } } }] : [];
        }),
      };
    },
  };
}

describe('pool arithmetic', () => {
  const p = { reserves: [9_000n, 1_000n], shares: 3_000n };

  it('adds at the ratio of the pool, rounding the other token up', () => {
    expect(aq.matchingAmounts(p, 0, 90n)).toEqual([90n, 10n]);
    expect(aq.matchingAmounts(p, 0, 91n)).toEqual([91n, 11n]);
    expect(aq.matchingAmounts(p, 1, 10n)).toEqual([90n, 10n]);
    expect(aq.matchingAmounts({ reserves: [0n, 0n] }, 0, 5n)).toEqual([5n, 0n]);
  });

  it('finds the most both balances allow, and never asks for more than there is', () => {
    expect(aq.mostAmounts(p, [900n, 1_000_000n])).toEqual([900n, 100n]);
    expect(aq.mostAmounts(p, [1_000_000n, 7n])).toEqual([63n, 7n]);
    let seed = 7n;
    const next = (max) => ((seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n) % max) + 1n;
    for (let i = 0; i < 3_000; i++) {
      const reserves = [next(10n ** 15n), next(10n ** 15n)];
      const balances = [next(10n ** 12n), next(10n ** 12n)];
      const most = aq.mostAmounts({ reserves }, balances);
      expect(most[0] <= balances[0] && most[1] <= balances[1]).toBe(true);
      expect(most[0] === balances[0] || most[1] === balances[1]).toBe(true); // one of the two is used up
    }
  });

  it('knows what a share is worth and what is left after slippage', () => {
    expect(aq.shareAmounts(p, 1_500n)).toEqual([4_500n, 500n]);
    expect(aq.shareAmounts({ reserves: [1n, 1n], shares: 0n }, 5n)).toEqual([0n, 0n]);
    expect(aq.atLeast(10_000n, 50)).toBe(9_950n);
  });
});

describe('reading a pool', () => {
  it('reads an ordinary pool', () => {
    expect(read(standard)).toEqual({
      ...ref,
      kind: 'standard',
      feeBps: 30,
      keepsBps: 5_000,
      reserves: [9_000n, 1_000n],
      shares: 1_000n,
      shareToken,
      paused: false,
      claimPaused: false,
      emergency: false,
      rewardRate: 40n,
      rewardShares: 500n,
      gauges: [],
    });
  });

  it('reads a stable pool, and what Aquarius has switched off', () => {
    const p = read({ ...stable, IsKilledDeposit: xdr.ScVal.scvBool(true), IsKilledClaim: xdr.ScVal.scvBool(true), EmergencyMode: xdr.ScVal.scvBool(true) });
    expect(p).toMatchObject({ kind: 'stable', feeBps: 10, reserves: [5n, 6n], paused: true, claimPaused: true, emergency: true });
  });

  it('counts rewards only until they end', () => {
    expect(read({ ...standard, PoolRewardConfig: config(40n, now) }).rewardRate).toBe(0n);
    const { PoolRewardConfig: _, ...without } = standard;
    expect(read(without).rewardRate).toBe(0n);
  });

  it('reads a concentrated pool', () => {
    expect(read(concentrated)).toMatchObject({ kind: 'concentrated', feeBps: 30, keepsBps: 5_000, reserves: [900n, 800n], shares: 9_000n, active: 5_000n, rewardShares: 6_000n, sqrt: 1, tick: 0, spacing: 60, paused: false, claimPaused: false });
    expect(read({ ...concentrated, IsKilledDeposit: xdr.ScVal.scvBool(true), ClaimKilled: xdr.ScVal.scvBool(true) })).toMatchObject({ paused: true, claimPaused: true });
    expect(read({ ...concentrated, Router: addr(FOO) })).toBeNull();
    expect(read({ ...concentrated, Token1: addr(EURC) })).toBeNull();
    expect(read({ ...concentrated, TickSpacing: i32(0) })).toBeNull();
  });

  it('reads what a concentrated pool pays right now', async () => {
    const t = Math.floor(Date.now() / 1000);
    const paid = (...plans) => vec([vec([u128(1n), u64(t), vec([u128(1n), u128(0n)]), vec(plans.map(([from, to, rate]) => vec([u64(from), u64(to), u128(rate)])))])]);
    const pays = async (...perToken) => {
      const entry = [pool, vec([word('RewardGlobalStatePacked')]), vec([vec(perToken.map((plans) => paid(...plans).value[0]))])];
      return (await aq.poolStates(node({ [pool]: concentrated }, [entry]), cfg, [ref]))[0];
    };
    const both = await pays([[t - 99, t - 9, 3n], [t - 9, t + 99, 40n]], [[t - 9, t + 60, 7n]]);
    expect(both).toMatchObject({ rewardRate: 40n, extras: [{ token: FOO, rate: 7n, until: t + 60 }] });
    expect((await aq.poolExtras(node(), [both])).get(pool)).toEqual([{ token: FOO, rate: 7n, until: t + 60 }]);
    expect(await pays([[t - 99, t - 9, 3n]], [[t + 9, t + 60, 7n]])).toMatchObject({ rewardRate: 0n, extras: [] });
    expect((await aq.poolStates(node({ [pool]: concentrated }), cfg, [ref]))[0].rewardRate).toBe(0n);
  });

  it('leaves out what it does not support or does not recognize', () => {
    const { ReserveA: _a, FeeFraction: _f, ...unknown } = standard;
    expect(read(unknown)).toBeNull();
    expect(read({ ...standard, Router: addr(FOO) })).toBeNull(); // somebody else's contract
    expect(read({ ...standard, TokenB: addr(EURC) })).toBeNull(); // not the tokens the router said
    expect(read(standard, { ...ref, tokens: [USDC, XLM] })).toBeNull(); // the other way round would mix up the amounts
    expect(read({})).toBeNull();
  });

  it('reads many pools with one question', async () => {
    const s = node({ [pool]: standard, [otherPool]: { ...standard, Router: addr(FOO) } });
    const got = await aq.poolStates(s, cfg, [ref, { ...ref, pool: otherPool }, { ...ref, pool: FOO }]);
    expect(got.map((p) => p.pool)).toEqual([pool]);
    expect(s.asked).toBe(1);
  });

  it('accepts a stable pool only for two tokens worth the same', () => {
    expect(aq.worthTheSame('PYUSD', 'USDC')).toBe(true);
    expect(aq.worthTheSame('XLM', 'yXLM')).toBe(true);
    expect(aq.worthTheSame('BTC', 'XLM')).toBe(false);
    expect(aq.worthTheSame('USDC', 'EURC')).toBe(false);
  });
});

describe('finding the pools', () => {
  /** A router with these entries: [tokens, { id: pool }]. */
  const routerWith = (sets, broken = () => false) => {
    const asked = [];
    return {
      asked,
      getAccount: async () => ({}),
      simulateTransaction: async (tx) => {
        const call = tx.operations[0].func.value;
        const [from, to] = call.args.map((a) => Number(scValToNative(a)));
        if (from === undefined || Number.isNaN(from)) return { result: { retval: u128(sets.length) } };
        asked.push([from, to]);
        if (broken(from)) return { error: 'busy' };
        const page = vec(sets.slice(from, to).map(([tokens, pools]) => vec([vec(tokens.map(addr)), map(Object.entries(pools).map(([k, p]) => [bytes(k), addr(p)]))])));
        return { result: { retval: xdr.ScVal.fromXdr(page.toXdr('base64'), 'base64') } }; // as it comes from the network
      },
    };
  };
  const filler = Array.from({ length: 58 }, () => [[FOO, USDC], { [id]: otherPool }]);

  it('goes through every page and keeps the pairs whose tokens are both listed', async () => {
    const s = routerWith([...filler, [[XLM, USDC], { [id]: pool, ['cd'.repeat(32)]: otherPool }], [[XLM, USDC, EURC], { [id]: FOO }]]);
    const found = await aq.findPools(s, cfg, new Set([XLM, USDC, EURC]));
    expect(s.asked).toEqual([[0, 25], [25, 50], [50, 60]]);
    expect(found).toEqual([
      { pool, id, tokens: [XLM, USDC] },
      { pool: otherPool, id: 'cd'.repeat(32), tokens: [XLM, USDC] },
    ]);
  });

  it('never passes a part of the list for the whole one', async () => {
    await expect(aq.findPools(routerWith(filler, (from) => from === 25), cfg, new Set([XLM]))).rejects.toThrow('did not answer');
    await expect(aq.findPools({ ...routerWith([]), simulateTransaction: async () => ({ error: 'busy' }) }, cfg, new Set([XLM]))).rejects.toThrow('did not answer');
  });
});

describe('what a vault has in the pools', () => {
  const state = { ...ref, shareToken };
  const balance = [shareToken, vec([word('Balance'), addr(vault)]), nativeToScVal(250n, { type: 'i128' })];
  const account = [pool, vec([word('UserRewardData'), addr(vault)]), struct({ to_claim: u128(1n) })];

  it('sees shares and reward accounts, also when only one of them is there', async () => {
    const at = async (...entries) => (await aq.poolPositions(node({}, entries), cfg, [state], vault)).get(pool);
    expect(await at(balance, account)).toEqual({ shares: 250n, rewards: true });
    expect(await at(balance)).toEqual({ shares: 250n, rewards: false });
    expect(await at(account)).toEqual({ shares: 0n, rewards: true }); // everything was taken out, AQUA may still be owed
    expect(await at()).toBeUndefined();
    expect((await aq.poolPositions(node(), cfg, [], vault)).size).toBe(0);
  });

  it('sees every price range in a concentrated pool, and that there is none left', async () => {
    const s = read(concentrated);
    const range = (lower, upper) => struct({ tick_lower: i32(lower), tick_upper: i32(upper) });
    const at = async (ranges, liquidity = {}) => {
      const entries = [[pool, vec([word('User'), addr(vault)]), u128(0n)], [pool, vec([word('UserRewardState'), addr(vault)]), u128(0n)]];
      const asked = {
        get_user_position_snapshot: () => struct({ ranges: vec(ranges.map(([a, b]) => range(a, b))), raw_liquidity: u128(ranges.reduce((sum, r) => sum + liquidity[String(r)], 0n)), weighted_liquidity: u128(0n) }),
        get_position: (args) => struct({ liquidity: u128(liquidity[args.slice(1).map(scValToNative).join(',')]) }),
      };
      const server = Object.assign(node({}, entries), {
        simulateTransaction: async (tx) => {
          const { functionName, args } = tx.operations[0].func.value;
          return { result: { retval: asked[String(functionName)](args) } };
        },
      });
      return (await aq.poolPositions(server, cfg, [s], vault)).get(pool);
    };
    expect(await at([[-60, 60]], { '-60,60': 5n })).toEqual({ shares: 5n, rewards: true, ranges: [{ range: [-60, 60], liquidity: 5n }] });
    expect(await at([[-60, 60], [120, 600]], { '-60,60': 5n, '120,600': 8n })).toEqual({ shares: 13n, rewards: true, ranges: [{ range: [-60, 60], liquidity: 5n }, { range: [120, 600], liquidity: 8n }] });
    expect(await at([])).toEqual({ shares: 0n, rewards: true, ranges: [] }); // all taken out, AQUA may still be owed
    expect((await aq.poolPositions(node(), cfg, [s], vault)).size).toBe(0);
  });

  it('reads what a pool owes, and never takes a silent node for nothing', async () => {
    const answers = { get_user_reward: u128(12n), gauges_get_reward_info: map([[addr(XLM), struct({ user_reward: u128(3n) })], [addr(USDC), struct({ user_reward: u128(0n) })]]) };
    const s = { simulateTransaction: async (tx) => ({ result: { retval: xdr.ScVal.fromXdr(answers[String(tx.operations[0].func.value.functionName)].toXdr('base64'), 'base64') } }) };
    expect(await aq.poolRewards(s, cfg, state, vault)).toEqual({ aqua: 12n, extra: [{ token: XLM, units: 3n }] });
    await expect(aq.poolRewards({ simulateTransaction: async () => Promise.reject(new Error('busy')) }, cfg, state, vault)).rejects.toThrow('busy');
  });

  it('finds other rewards of a pool while they are being paid', async () => {
    const at = (start, end, tps) => struct({ expired_at: nativeToScVal(BigInt(end), { type: 'u64' }), start_at: nativeToScVal(BigInt(start), { type: 'u64' }), tps: u128(tps) });
    const p = read({ ...standard, RewardGaugesMap: map([[addr(XLM), addr(gauge)]]) });
    expect(p.gauges).toEqual([{ token: XLM, gauge }]);
    const extras = async (...configs) => (await aq.poolExtras(node({ [gauge]: { RewardConfigs: vec(configs) } }), [p], now)).get(pool);
    expect(await extras(at(now - 9, now, 5n), at(now, now + 9, 7n), at(now + 9, now + 20, 8n))).toEqual([{ token: XLM, rate: 7n, until: now + 9 }]);
    expect(await extras(at(now - 9, now, 5n), at(now + 9, now + 20, 8n))).toBeUndefined();
    expect((await aq.poolExtras(node(), [p], now)).size).toBe(0);
  });
});

describe('what the vault authorizes', () => {
  const state = { ...read(standard) };
  const amounts = [90n, 10n];
  const deposit = { vault, state, amounts, minShares: 9n };
  const idBytes = Uint8Array.from(Buffer.from(id, 'hex'));
  const asked = (over = {}) => ({
    contract: router,
    fn: 'deposit',
    args: [vault, [XLM, USDC], idBytes, amounts, 9n],
    subs: [
      {
        contract: pool,
        fn: 'deposit',
        args: [vault, amounts, 9n],
        subs: [
          { contract: XLM, fn: 'transfer', args: [vault, pool, 90n], subs: [] },
          { contract: USDC, fn: 'transfer', args: [vault, pool, 10n], subs: [] },
        ],
        ...over,
      },
    ],
  });

  it('builds the calls the pages describe', () => {
    for (const n of ['testnet', 'mainnet']) expect(AQUARIUS_ROUTER[n]).toBe(aq.AQUARIUS[n].router); // swaps and pools go to the same router
    const args = (func) => {
      const { contractAddress, functionName, args: list } = func.value;
      return [Address.fromScAddress(contractAddress).toString(), String(functionName), ...list.map(scValToNative)];
    };
    expect(args(aq.aquariusCalls.deposit(router, deposit)).map((x) => (x instanceof Uint8Array ? Buffer.from(x).toString('hex') : x))).toEqual([router, 'deposit', vault, [XLM, USDC], id, amounts, 9n]);
    expect(args(aq.aquariusCalls.withdraw(router, { vault, state, shares: 7n, minAmounts: [6n, 5n] })).slice(-2)).toEqual([7n, [6n, 5n]]);
    expect(args(aq.aquariusCalls.claim(router, { vault, state })).slice(0, 3)).toEqual([router, 'claim', vault]);
    expect(args(aq.aquariusCalls.claimExtra(router, { vault, state }))).toEqual([pool, 'gauges_claim', vault]);
  });

  it('accepts exactly the deposit that was reviewed', () => {
    expect(aq.isExactly('deposit', router, deposit, [asked()])).toBe(true);
  });

  it('refuses anything else', () => {
    const [xlm, usdc] = asked().subs[0].subs;
    const refused = [
      [],
      [asked(), asked()],
      [{ ...asked(), contract: FOO }],
      [{ ...asked(), args: [vault, [XLM, USDC], new Uint8Array(32), amounts, 9n] }], // another pool of the same pair
      [asked({ contract: otherPool })],
      [asked({ subs: [{ ...xlm, args: [vault, pool, 91n] }, usdc] })], // more than was reviewed
      [asked({ subs: [{ ...xlm, args: [vault, FOO, 90n] }, usdc] })], // to somebody else
      [asked({ subs: [xlm, usdc, { contract: EURC, fn: 'transfer', args: [vault, pool, 1n], subs: [] }] })], // one payment too many
      [asked({ subs: [xlm] })],
    ];
    for (const calls of refused) expect(aq.isExactly('deposit', router, deposit, calls)).toBe(false);
  });

  it('checks withdrawals and claims the same way', () => {
    const out = { vault, state, shares: 7n, minAmounts: [6n, 5n] };
    const burn = { contract: shareToken, fn: 'burn', args: [vault, 7n], subs: [] };
    const call = (sub) => ({ contract: router, fn: 'withdraw', args: [vault, [XLM, USDC], idBytes, 7n, [6n, 5n]], subs: [{ contract: pool, fn: 'withdraw', args: [vault, 7n, [6n, 5n]], subs: [sub] }] });
    expect(aq.isExactly('withdraw', router, out, [call(burn)])).toBe(true);
    expect(aq.isExactly('withdraw', router, out, [call({ ...burn, args: [vault, 8n] })])).toBe(false);
    const claim = { contract: router, fn: 'claim', args: [vault, [XLM, USDC], idBytes], subs: [{ contract: pool, fn: 'claim', args: [vault], subs: [] }] };
    expect(aq.isExactly('claim', router, { vault, state }, [claim])).toBe(true);
    expect(aq.isExactly('claim', router, { vault, state }, [{ ...claim, subs: [] }])).toBe(false);
    expect(aq.isExactly('claimExtra', router, { vault, state }, [{ contract: pool, fn: 'gauges_claim', args: [vault], subs: [] }])).toBe(true);
    expect(aq.isExactly('claimExtra', router, { vault, state }, [{ contract: pool, fn: 'gauges_claim', args: [vault], subs: [burn] }])).toBe(false);
  });

  it('asks a concentrated pool itself, and accepts only the reviewed range and amounts', () => {
    const s = read(concentrated);
    const range = [-60, 120];
    const pay = (token, units, to = pool) => ({ contract: token, fn: 'transfer', args: [vault, to, units], subs: [] });
    const add = { vault, state: s, range, amounts, minLiquidity: 9n };
    const call = (args, subs) => ({ contract: pool, fn: 'deposit_position', args, subs });
    const args = [vault, -60, 120, amounts, 9n];
    const ok = (action, params, ...calls) => aq.isExactly(action, router, params, calls);
    expect(ok('depositRange', add, call(args, [pay(XLM, 90n), pay(USDC, 10n)]))).toBe(true);
    expect(ok('depositRange', add, call(args, [pay(XLM, 90n)]))).toBe(false);
    expect(ok('depositRange', add, call(args, [pay(XLM, 90n), pay(USDC, 11n)]))).toBe(false);
    expect(ok('depositRange', add, call(args, [pay(XLM, 90n), pay(USDC, 10n, FOO)]))).toBe(false);
    expect(ok('depositRange', add, call([vault, -60, 180, amounts, 9n], [pay(XLM, 90n), pay(USDC, 10n)]))).toBe(false); // another range
    expect(ok('depositRange', add, call([FOO, -60, 120, amounts, 9n], [pay(XLM, 90n), pay(USDC, 10n)]))).toBe(false); // for somebody else
    expect(ok('depositRange', add, { ...call(args, [pay(XLM, 90n), pay(USDC, 10n)]), contract: otherPool })).toBe(false);
    // above the price a range takes the first token only, and then only that one may leave the vault
    const one = { ...add, amounts: [90n, 0n] };
    const oneArgs = [vault, -60, 120, [90n, 0n], 9n];
    expect(ok('depositRange', one, call(oneArgs, [pay(XLM, 90n)]))).toBe(true);
    expect(ok('depositRange', one, call(oneArgs, [pay(XLM, 90n), pay(USDC, 0n)]))).toBe(false);

    const out = { vault, state: s, range, liquidity: 7n, minAmounts: [6n, 5n] };
    const taken = { contract: pool, fn: 'withdraw_position', args: [vault, -60, 120, 7n, [6n, 5n]], subs: [] };
    expect(ok('withdrawRange', out, taken)).toBe(true);
    expect(ok('withdrawRange', out, { ...taken, args: [vault, -60, 120, 8n, [6n, 5n]] })).toBe(false);
    expect(ok('withdrawRange', out, { ...taken, subs: [pay(XLM, 1n)] })).toBe(false);
    const claim = { contract: pool, fn: 'claim_position_fees', args: [vault, -60, 120], subs: [] };
    expect(ok('claimFees', { vault, state: s, range }, claim)).toBe(true);
    expect(ok('claimFees', { vault, state: s, range }, { ...claim, subs: [pay(USDC, 1n)] })).toBe(false);

    const sent = (func) => [Address.fromScAddress(func.value.contractAddress).toString(), String(func.value.functionName), ...func.value.args.map(scValToNative)];
    expect(sent(aq.aquariusCalls.depositRange(router, add))).toEqual([pool, 'deposit_position', ...args]);
    expect(sent(aq.aquariusCalls.withdrawRange(router, out))).toEqual([pool, 'withdraw_position', ...taken.args]);
    expect(sent(aq.aquariusCalls.claimFees(router, { vault, state: s, range }))).toEqual([pool, 'claim_position_fees', ...claim.args]);
  });

  it("explains Aquarius' own error numbers", async () => {
    const answers = (error) => ({ getAccount: async (a) => ({ accountId: () => a, sequenceNumber: () => '1', incrementSequenceNumber() {} }), simulateTransaction: async () => ({ error }) });
    const failing = (error, errors) => prepareDappCall(answers(error), cfg, { courierPub: Keypair.random().publicKey(), vault, func: aq.aquariusCalls.claim(router, { vault, state }), errors });
    await expect(failing('HostError: Error(Contract, #2006)\n\nEvent log', aq.AQUARIUS_ERRORS)).rejects.toThrow('slippage limit; review it again');
    await expect(failing('HostError: Error(Contract, #205)', aq.AQUARIUS_ERRORS)).rejects.toThrow('paused deposits');
  });
});

describe('prices and earnings', () => {
  const decimals = new Map([XLM, USDC, EURC, FOO].map((t) => [t, 7]));
  const p = (tokens, reserves, kind = 'standard') => ({ pool, tokens, kind, reserves: reserves.map((r) => BigInt(r) * 10_000_000n), shares: 100n });
  const deep = p([XLM, USDC], [1_000, 200]);

  it('takes a missing price from the deepest pool, however many steps away', () => {
    const usd = aq.pricesFromPools([p([XLM, USDC], [10, 9]), deep, p([USDC, EURC], [100, 80]), p([FOO, contract(20)], [1, 1])], { [XLM]: 0.2 }, new Map([...decimals, [contract(20), 7]]));
    expect(usd[USDC]).toBeCloseTo(1);
    expect(usd[EURC]).toBeCloseTo(1.25);
    expect(usd[FOO]).toBeUndefined(); // nothing leads there
    expect(aq.pricesFromPools([deep], {}, decimals)).toEqual({});
  });

  it('counts both tokens of a stable pool as worth the same, and ignores empty pools', () => {
    expect(aq.pricesFromPools([p([USDC, EURC], [900, 100], 'stable')], { [USDC]: 1 }, decimals)[EURC]).toBe(1);
    expect(aq.pricesFromPools([{ ...deep, shares: 0n }], { [XLM]: 0.2 }, decimals)[USDC]).toBeUndefined();
    expect(aq.alive(deep)).toBe(true);
    expect(aq.alive({ ...deep, reserves: [1n, 0n] })).toBe(false);
  });

  it('puts a dollar value on amounts only when both prices are known', () => {
    expect(aq.usdOf(deep, deep.reserves, { [XLM]: 0.2, [USDC]: 1 }, decimals)).toBeCloseTo(400);
    expect(aq.usdOf(deep, deep.reserves, { [XLM]: 0.2 }, decimals)).toBeNull();
  });

  it('sees when a pool is off the market', () => {
    expect(aq.offMarket(deep, { [XLM]: 0.2, [USDC]: 1 }, decimals)).toBeCloseTo(0);
    expect(aq.offMarket(deep, { [XLM]: 0.3, [USDC]: 1 }, decimals)).toBeCloseTo(50);
    expect(aq.offMarket(deep, { [XLM]: 0.3 }, decimals)).toBeNull();
    expect(aq.offMarket({ ...deep, kind: 'stable' }, { [XLM]: 0.3, [USDC]: 1 }, decimals)).toBeNull();
  });

  it('takes the price of a concentrated pool from its range, not from what lies in it', () => {
    const s = { ...p([FOO, XLM], [1_000, 999]), kind: 'concentrated', sqrt: 2 };
    expect(aq.poolPrice(s, decimals)).toBe(4);
    expect(aq.pricesFromPools([s], { [XLM]: 0.2 }, decimals)[FOO]).toBeCloseTo(0.8, 9);
    expect(aq.offMarket(s, { [XLM]: 0.2, [FOO]: 0.8 }, decimals)).toBeLessThan(0.01);
    expect(aq.offMarket(s, { [XLM]: 0.2, [FOO]: 0.4 }, decimals)).toBeGreaterThan(0.3);
  });

  it('works out what fees and rewards come to in a year', () => {
    // $1,000 traded in a day at 0.3%, of which the liquidity keeps half, in a pool of $10,000
    expect(aq.feesPerYear({ feeBps: 30, keepsBps: 5_000 }, 10_000, 1_000, 86_400)).toBeCloseTo(5.475);
    expect(aq.feesPerYear({ feeBps: 30, keepsBps: 5_000 }, 0, 1_000, 86_400)).toBeNull();
    // one token of $0.01 per second for the whole pool, and shares that count more than once
    const paying = { shares: 100n, rewardShares: 200n };
    expect(aq.rewardsPerYear(paying, 1_000_000, { rate: 10_000_000n, usd: 0.01 })).toBeCloseTo(15.768);
    expect(aq.rewardsPerYear(paying, 1_000_000, { rate: 0n, usd: 0.01 })).toBeNull();
    expect(aq.rewardsPerYear(paying, 1_000_000, { rate: 10_000_000n, usd: undefined })).toBeNull();
  });
});

describe('a day of trades', () => {
  const states = Array.from({ length: 12 }, (_, i) => ({ pool: contract(40 + i), tokens: [XLM, USDC] }));
  const trade = (ledger, p, tokenIn, units) => ({ ledger, contractId: p, topic: [word('trade'), addr(tokenIn), addr(USDC), addr(vault)], value: vec([nativeToScVal(units, { type: 'i128' }), nativeToScVal(1n, { type: 'i128' })]) });

  it('adds up what was paid in, for many pools at once', async () => {
    const events = [trade(5, states[0].pool, XLM, 70n), trade(6, states[0].pool, XLM, 30n), trade(7, states[0].pool, USDC, 4n), trade(8, states[11].pool, USDC, 9n), trade(9, states[1].pool, FOO, 1n), { ...trade(9, states[1].pool, XLM, 1n), value: word('odd') }];
    const filters = [];
    const s = { getEvents: async (q) => (filters.push(q.filters), { events: events.filter((e) => e.ledger >= q.startLedger && e.ledger < q.endLedger) }) };
    const { byPool, lastLedger } = await aq.poolTrades(s, states, { startLedger: 1, endLedger: 100 }, (state, amounts, from) => (state === states[0] ? Number(amounts[from]) : 1000));
    expect(lastLedger).toBe(100);
    expect(byPool.get(states[0].pool)).toEqual({ trades: 3, paidIn: [100n, 4n], size: 104 });
    expect(byPool.get(states[11].pool)).toEqual({ trades: 1, paidIn: [0n, 9n], size: 1000 });
    expect(byPool.get(states[1].pool)).toEqual({ trades: 0, paidIn: [0n, 0n], size: 0 }); // neither of its tokens, or no trade at all
    expect(filters[0].map((f) => f.contractIds.length)).toEqual([5, 5, 2]); // what a node accepts per filter
  });
});

describe('two steps in a row', () => {
  it('waits until the ledger has moved on', async () => {
    vi.useFakeTimers();
    let ledger = 100;
    const s = { getLatestLedger: vi.fn(async () => ({ sequence: ledger++ })) };
    const waiting = aq.pastLedger(s, 100);
    await vi.runAllTimersAsync();
    await waiting;
    expect(s.getLatestLedger).toHaveBeenCalledTimes(3); // 100, 101, 102
    await aq.pastLedger(s, 0);
    expect(s.getLatestLedger).toHaveBeenCalledTimes(4); // nothing to wait for
    vi.useRealTimers();
  });
});
