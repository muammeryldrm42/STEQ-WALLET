// Aquarius liquidity pools from a STEQ vault, end to end on testnet, against Aquarius' own deployment there:
//   1. a fresh vault gets XLM and swaps some of it for the other tokens
//   2. XLM/USDC, an ordinary pool: add liquidity, add again with too much USDC (the surplus must come back
//      in the same transaction), a deposit with an impossible minimum must be refused, take half out, take
//      the rest out
//   3. a stable pool: add and take out
//   4. a pool that pays AQUA: add, claim, take everything out, and claim what was still owed
//   5. a concentrated pool: add between two prices, trade in the pool, claim the trading fees, take half out,
//      take the rest out with its fees, and add on one side of the price only
// Every step is signed by the vault with ML-DSA-87 and only after the wallet's own check that the call asks
// for exactly what was meant. The pool's own answers are compared with the vault's balances each time.
//
//   npm run e2e:aquarius
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Asset, Keypair, scValToNative } from '@stellar/stellar-sdk';
import { connect, friendbot } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import { AQUARIUS_ROUTER, courierTokenTransfer, deployVault, knownAssets, launchBalances, prepareDappCall, prepareVaultSwap, quoteSwap, sendPreparedVaultTx } from '../core/wallet.mjs';
import {
  AQUARIUS,
  AQUARIUS_ERRORS,
  aquariusCalls,
  atLeast,
  estimateDeposit,
  estimateRangeDeposit,
  estimateRangeWithdraw,
  findPools,
  inRange,
  isExactly,
  leastAmounts,
  leastLiquidity,
  matchingAmounts,
  matchingInRange,
  pastLedger,
  poolPositions,
  poolRewards,
  poolStates,
  priceAt,
  priceNow,
  rangeFees,
  rangeOf,
  shareAmounts,
} from '../core/aquarius.mjs';

const TEST_ISSUER = 'GAHPYWLK6YRN7CVYZOO4H3VDRZ7PVF5UJGLZCSPAEIKJE2XSWF5LAGER'; // Aquarius' test tokens
const xlm = (n) => BigInt(Math.round(n * 1e7));
const text = (units) => (Number(units) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 7 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function must(ok, what) {
  if (!ok) throw new Error(what);
  console.log(`  ok: ${what}`);
}

const { server, cfg } = await connect('testnet', process.env.STELLAR_RPC_URL);
const { router, aqua } = AQUARIUS.testnet;
AQUARIUS_ROUTER.testnet = router; // the wallet swaps on Aquarius on mainnet only; here it gets the test tokens
const link = (h) => `${cfg.explorer}/tx/${h}`;
const XLM = Asset.native().contractId(cfg.passphrase);
const USDC = knownAssets(cfg).find((a) => a.code === 'USDC').sac;
const [T_USDC, T_USDT] = ['USDC', 'USDT'].map((c) => new Asset(c, TEST_ISSUER).contractId(cfg.passphrase));
const code = (t) => ({ [XLM]: 'XLM', [USDC]: 'USDC', [T_USDC]: 'USDC (Aquarius test token)', [T_USDT]: 'USDT (Aquarius test token)', [aqua]: 'AQUA' })[t] ?? t;
const report = { network: 'testnet', at: new Date().toISOString(), router, about: "Liquidity in Aquarius pools from a STEQ vault, every call signed with ML-DSA-87, run against Aquarius' own testnet deployment.", tx: {} };

const courier = Keypair.random();
await friendbot(cfg, courier.publicKey());
const owner = deriveVaultKeys(randomBytes(64));
const factory = JSON.parse(readFileSync('deployments/testnet.json', 'utf8')).factory;
console.log('Deploying a vault (testnet can be expensive: the free XLM for it comes from friendbot)...');
const deployed = await deployVault(server, cfg, courier, factory, owner.publicKey);
const { vault } = deployed;
report.vault = vault;
report.tx.deploy_vault = deployed.hash;
console.log(`  vault ${vault}\n  ${link(deployed.hash)}`);
report.tx.fund_vault = (await courierTokenTransfer(server, cfg, courier, XLM, vault, xlm(2000))).hash;

const held = async (...tokens) => {
  const all = await launchBalances(server, tokens, vault);
  return tokens.map((t) => all[t] ?? 0n);
};
/** Signs and sends, then waits until a slower node has the result too: the next step reads balances and pools. */
async function send(prep) {
  const done = await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: owner.secretKey, hostFnXdr: prep.hostFnXdr, authXdr: prep.authXdr });
  await pastLedger(server, done.result.ledger);
  return done;
}

async function buy(token, units) {
  const q = await quoteSwap(server, cfg, { fromSac: XLM, toSac: token, units, venues: ['aquarius'] });
  const prep = await prepareVaultSwap(server, cfg, { courierPub: courier.publicKey(), vault, fromSac: XLM, toSac: token, units, minOut: atLeast(q.out, 200), deadlineSec: Math.floor(Date.now() / 1000) + 300, ...q });
  const { hash } = await send(prep);
  console.log(`  swapped ${text(units)} XLM for ${code(token)}: ${link(hash)}`);
}

/** Simulates, checks that the vault is asked for exactly this, signs, sends. */
async function run(label, action, params) {
  const func = aquariusCalls[action](router, { vault, ...params });
  const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func, errors: AQUARIUS_ERRORS });
  if (!isExactly(action, router, { vault, ...params }, prep.calls)) throw new Error(`${action} asks the vault for something else: ${JSON.stringify(prep.calls, (_, v) => (typeof v === 'bigint' ? String(v) : v))}`);
  const { hash, result } = await send(prep);
  report.tx[label] = hash;
  console.log(`  ${label}: ${link(hash)}`);
  return scValToNative(result.returnValue);
}

async function poolOf(tokens, kind) {
  const pools = await poolStates(server, cfg, await findPools(server, cfg, new Set(tokens)));
  const fit = pools.filter((p) => p.kind === kind && p.reserves.every((r) => r > 0n)).sort((a, b) => Number(b.reserves[0] - a.reserves[0]));
  if (!fit.length) throw new Error(`no ${kind} pool for ${tokens.map(code).join(' and ')} on testnet`);
  return fit[0];
}
const fresh = async (state) => (await poolStates(server, cfg, [state]))[0];
const mine = async (state) => (await poolPositions(server, cfg, [state], vault)).get(state.pool) ?? { shares: 0n, rewards: false };

async function add(label, state, amounts) {
  const before = await held(...state.tokens);
  const had = (await mine(state)).shares;
  const minShares = atLeast(await estimateDeposit(server, cfg, state, amounts), 50);
  const [paid, got] = await run(label, 'deposit', { state, amounts, minShares });
  const after = await held(...state.tokens);
  const now = (await mine(state)).shares;
  console.log(`    the pool took ${paid.map((p, i) => `${text(p)} ${code(state.tokens[i])}`).join(' + ')} for ${got} shares`);
  must(before.every((b, i) => b - after[i] === BigInt(paid[i])), 'the vault paid exactly that');
  must(paid.every((p, i) => BigInt(p) <= amounts[i]), 'never more than was signed for');
  must(now - had === BigInt(got) && BigInt(got) >= minShares, 'the vault holds the new shares');
  return paid.map(BigInt);
}

async function takeOut(label, state, shares) {
  const now = await fresh(state);
  const minAmounts = shareAmounts(now, shares).map((x) => atLeast(x, 50));
  const before = await held(...state.tokens);
  const had = (await mine(state)).shares;
  const got = (await run(label, 'withdraw', { state, shares, minAmounts })).map(BigInt);
  const after = await held(...state.tokens);
  console.log(`    got ${got.map((p, i) => `${text(p)} ${code(state.tokens[i])}`).join(' + ')}`);
  must(after.every((a, i) => a - before[i] === got[i] && got[i] >= minAmounts[i]), 'both tokens arrived in the vault, at least the signed minimum');
  must(had - (await mine(state)).shares === shares, 'only those shares are gone');
  return got;
}

console.log('\n1. XLM/USDC, an ordinary pool');
await buy(USDC, xlm(300));
const pool = await poolOf([XLM, USDC], 'standard');
console.log(`  pool ${pool.pool}: ${pool.reserves.map((r, i) => `${text(r)} ${code(pool.tokens[i])}`).join(' + ')}, fee ${pool.feeBps / 100}%`);
const x = pool.tokens.indexOf(XLM);
await add('add_liquidity', pool, matchingAmounts(pool, x, xlm(100)));
const again = matchingAmounts(await fresh(pool), x, xlm(50));
again[1 - x] *= 3n;
const took = await add('add_with_surplus', pool, again);
must(took[1 - x] < again[1 - x] / 2n, 'the USDC that did not fit the ratio came back in the same transaction');
const greedy = matchingAmounts(await fresh(pool), x, xlm(10));
const refused = await run('impossible_minimum', 'deposit', { state: pool, amounts: greedy, minShares: (await estimateDeposit(server, cfg, pool, greedy)) * 2n }).then(() => null, (e) => e.message);
must(refused === AQUARIUS_ERRORS[2006], `a deposit that would give too little is refused: "${refused}"`);
report.impossible_minimum = refused;
const all = (await mine(pool)).shares;
await takeOut('take_half_out', pool, all / 2n);
await takeOut('take_the_rest_out', pool, (await mine(pool)).shares);
must((await mine(pool)).shares === 0n, 'nothing is left in the pool');

console.log('\n2. A stable pool');
await buy(T_USDC, xlm(300));
await buy(T_USDT, xlm(300));
const stable = await poolOf([T_USDC, T_USDT], 'stable');
console.log(`  pool ${stable.pool}: ${stable.reserves.map((r, i) => `${text(r)} ${code(stable.tokens[i])}`).join(' + ')}, fee ${stable.feeBps / 100}%`);
const have = await held(...stable.tokens);
let part = matchingAmounts(stable, 0, have[0] / 4n);
if (part[1] > have[1]) part = matchingAmounts(stable, 1, have[1] / 2n); // the test pools are small: 300 XLM may buy little of the second token
await add('stable_add', stable, part);
await takeOut('stable_take_out', stable, (await mine(stable)).shares);

console.log('\n3. A pool that pays AQUA');
const paying = (await poolStates(server, cfg, await findPools(server, cfg, new Set([XLM, T_USDC])))).filter((p) => p.kind === 'standard' && p.rewardRate > 0n && p.reserves[0] > 0n).sort((a, b) => Number(b.rewardRate - a.rewardRate))[0];
if (!paying) {
  console.log('  no such pool on testnet right now: skipped');
  report.rewards = 'skipped: no testnet pool paid AQUA at the time';
} else {
  const i = paying.tokens.indexOf(XLM);
  const usdcHeld = (await held(T_USDC))[0];
  const amounts = matchingAmounts(paying, i, xlm(100));
  await add('rewards_add', paying, amounts[1 - i] <= usdcHeld ? amounts : matchingAmounts(paying, 1 - i, usdcHeld));
  await sleep(45_000);
  const owed = await poolRewards(server, cfg, paying, vault);
  console.log(`  after 45 seconds the pool owes ${text(owed.aqua)} AQUA`);
  must(owed.aqua > 0n, 'AQUA adds up');
  const [before] = await held(aqua);
  const claimed = BigInt(await run('claim_aqua', 'claim', { state: paying }));
  must((await held(aqua))[0] - before === claimed && claimed >= owed.aqua, `${text(claimed)} AQUA arrived in the vault`);
  await sleep(20_000);
  await takeOut('rewards_take_out', paying, (await mine(paying)).shares);
  const rest = await poolRewards(server, cfg, paying, vault);
  const left = await mine(paying);
  must(left.shares === 0n && left.rewards && rest.aqua > 0n, `after taking everything out, ${text(rest.aqua)} AQUA is still owed and the wallet can see it`);
  const last = BigInt(await run('claim_after_leaving', 'claim', { state: paying }));
  must(last === rest.aqua && (await poolRewards(server, cfg, paying, vault)).aqua === 0n, 'and it can still be claimed');
}

console.log('\n4. A concentrated pool');
const DEC = [7, 7];
const narrow = await poolOf([XLM, USDC], 'concentrated');
const at = narrow.tokens.indexOf(XLM);
const price = priceNow(narrow, DEC);
const range = rangeOf(price * 0.75, price * 1.25, narrow.spacing, DEC);
const words = (r) => `${priceAt(r[0], DEC).toPrecision(4)} to ${priceAt(r[1], DEC).toPrecision(4)} ${code(narrow.tokens[1])} per ${code(narrow.tokens[0])}`;
console.log(`  pool ${narrow.pool}: price ${price.toPrecision(5)}, range ${words(range)}`);
const rangeNow = async (r) => (await mine(narrow)).ranges?.find((x) => String(x.range) === String(r))?.liquidity ?? 0n;

async function addRange(label, r, typed, units) {
  const state = await fresh(narrow);
  const amounts = matchingInRange(state, r, typed, units);
  const { spent, liquidity } = await estimateRangeDeposit(server, cfg, state, r, amounts);
  const minLiquidity = leastLiquidity(liquidity, amounts, state.sqrt, r, 50);
  const before = await held(...state.tokens);
  const had = await rangeNow(r);
  const [paid, got] = await run(label, 'depositRange', { state, range: r, amounts, minLiquidity });
  const after = await held(...state.tokens);
  console.log(`    the pool took ${paid.map((p, i) => `${text(p)} ${code(state.tokens[i])}`).join(' + ')} for ${got} liquidity (estimated ${liquidity})`);
  must(before.every((b, i) => b - after[i] === BigInt(paid[i])) && paid.every((p, i) => BigInt(p) <= amounts[i]), 'the vault paid exactly that, never more than was signed for');
  must((await rangeNow(r)) - had === BigInt(got) && BigInt(got) >= minLiquidity && spent.length === 2, 'the vault has the new liquidity in that range');
}
async function outOfRange(label, r, liquidity) {
  const state = await fresh(narrow);
  const fees = await rangeFees(server, cfg, state, vault, r);
  const total = await estimateRangeWithdraw(server, cfg, state, vault, r, liquidity);
  const minAmounts = leastAmounts(liquidity, state.sqrt, r, 50).map((x, i) => (x + fees[i] > total[i] ? total[i] : x + fees[i]));
  const before = await held(...state.tokens);
  const had = await rangeNow(r);
  const got = (await run(label, 'withdrawRange', { state, range: r, liquidity, minAmounts })).map(BigInt);
  const after = await held(...state.tokens);
  console.log(`    got ${got.map((p, i) => `${text(p)} ${code(state.tokens[i])}`).join(' + ')}, of it fees ${fees.map(text).join(' + ')}`);
  must(after.every((a, i) => a - before[i] === got[i] && got[i] >= minAmounts[i]), 'both tokens arrived in the vault, at least the signed minimum');
  must(had - (await rangeNow(r)) === liquidity, 'only that liquidity is gone');
}
/** The vault trades in this very pool, so that it earns fees. */
async function trade(from, units) {
  const to = narrow.tokens[1 - narrow.tokens.indexOf(from)];
  const chain = [{ tokens: narrow.tokens, pool: narrow.id, tokenOut: to }];
  const prep = await prepareVaultSwap(server, cfg, { courierPub: courier.publicKey(), vault, fromSac: from, toSac: to, units, minOut: 1n, deadlineSec: Math.floor(Date.now() / 1000) + 300, venue: 'aquarius', chain });
  const { hash } = await send(prep);
  console.log(`  swapped ${text(units)} ${code(from)} in this pool: ${link(hash)}`);
  return hash;
}

await addRange('range_add', range, at, xlm(100));
report.tx.range_trade = await trade(XLM, xlm(50));
const earned = await rangeFees(server, cfg, narrow, vault, range);
must(earned.some((f) => f > 0n), `the range earned ${earned.map((f, i) => `${text(f)} ${code(narrow.tokens[i])}`).join(' + ')} from that trade`);
const beforeFees = await held(...narrow.tokens);
const paidFees = (await run('range_claim_fees', 'claimFees', { state: narrow, range })).map(BigInt);
const afterFees = await held(...narrow.tokens);
must(paidFees.every((f, i) => f >= earned[i] && afterFees[i] - beforeFees[i] === f), 'the fees arrived in the vault, the liquidity stayed');
await trade(XLM, xlm(20));
await outOfRange('range_take_half_out', range, (await rangeNow(range)) / 2n);
await outOfRange('range_take_the_rest_out', range, await rangeNow(range));
const now = await fresh(narrow);
const p = priceNow(now, DEC);
// XLM alone: above the price when it is the first token, below when it is the second
const side = at === 0 ? rangeOf(p * 1.1, p * 1.3, now.spacing, DEC) : rangeOf(p * 0.7, p * 0.9, now.spacing, DEC);
must(!inRange(now.tick, side) && matchingInRange(now, side, 1 - at, 1n) === null, `outside the price (${words(side)}) a range takes XLM only`);
await addRange('one_sided_add', side, at, xlm(10));
await outOfRange('one_sided_take_out', side, await rangeNow(side));

writeFileSync('deployments/testnet-aquarius.json', JSON.stringify(report, null, 2) + '\n');
console.log('\nAll checks passed. Report saved to deployments/testnet-aquarius.json');
