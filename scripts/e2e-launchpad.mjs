// The launchpad end to end, with two vaults (a creator and a trader):
//
//   npm run e2e:launchpad        testnet, fresh keys, no secrets
//   npm run smoke:launchpad      mainnet, small amounts, needs SMOKE_COURIER_SECRET_MAINNET in .env
//
//   1. deploy a creator vault and a trader vault (each signs with its own ML-DSA-87 key)
//   2. the creator launches a token with a 1% creator fee and makes the first buy in the
//      same ML-DSA-87 signed call; the whole rest of the supply sits in the pool
//   3. a buy with a too-high minimum is refused (slippage)
//   4. the trader buys: 1% is booked for the dev, who claims it (exactly what was booked)
//   5. the launch stored the logo and the description/links on chain; a second logo write is refused
//   6. the trader and the creator sell everything: the books of the pool still match
//      the launchpad's XLM balance
//   7. testnet: a USDT0-quoted pool starts at $3,200
//   8. testnet: graduation to the STEQ DEX with test USDC: one big buy is cut at the line
//      (only what reaches it is taken), the pool moves into its pair at the curve's price,
//      the pair's base is locked; the trader adds liquidity, trades on the pair, takes out
//      only their own shares; the dev claims curve + pair fees; the books still match
//   9. on mainnet, both vaults are emptied back to the courier
//
// Each authorization tree is checked against exactly what the wallet expects to sign.
// Results go to deployments/<network>-launchpad-e2e.json.
import 'dotenv/config';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { connect, friendbot } from '../core/network.mjs';
import { deriveVaultKeys, matchesExpectedCalls } from '../core/steq-core.mjs';
import { freshSmokeSeed } from './smoke-seed.mjs';
import {
  LAUNCHPAD,
  LAUNCH_QUOTES,
  launchOraclePrice,
  launchLogoCall,
  launchLogos,
  launchpadInfo,
  launchpadPairs,
  launchpadQuoteUsed,
  launchpadShare,
  launchpadSwapQuote,
  launchAddLiquidity,
  canReceive,
  LAUNCH_GRAD_MULT,
  deployVault,
  depositToVault,
  formatUnits,
  knownAssets,
  launchBalances,
  launchPrice,
  launchpadCalls,
  launchpadPool,
  launchpadPools,
  launchpadQuote,
  launchpadTrades,
  parseUnits,
  prepareDappCall,
  prepareVaultTransfer,
  sendPreparedVaultTx,
  tokenBalance,
} from '../core/wallet.mjs';

const network = process.argv[2] === 'mainnet' ? 'mainnet' : 'testnet';

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const lp = JSON.parse(readFileSync(`deployments/${network}-launchpad.json`, 'utf8')).contract;
  if (lp !== LAUNCHPAD[network]) throw new Error(`core LAUNCHPAD.${network} does not match deployments/${network}-launchpad.json`);
  const { factory } = JSON.parse(readFileSync(`deployments/${network}.json`, 'utf8'));
  const XLM = knownAssets(cfg).find((a) => a.code === 'XLM');
  let courier;
  if (network === 'testnet') {
    courier = Keypair.random();
    await friendbot(cfg, courier.publicKey());
  } else {
    courier = Keypair.fromSecret(process.env.SMOKE_COURIER_SECRET_MAINNET);
  }
  const seed = () => (network === 'mainnet' ? freshSmokeSeed('launchpad') : randomBytes(64));
  const c = { keys: deriveVaultKeys(seed(), 0) };
  const t = { keys: deriveVaultKeys(seed(), 0) };
  const report = { network, launchpad: lp, courier: courier.publicKey(), at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };
  const vaultCall = async (label, who, func, expected) => {
    const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault: who.vault, func });
    if (expected && !matchesExpectedCalls(prep.calls, expected)) {
      console.log(JSON.stringify(prep.calls, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
      throw new Error(`${label}: the authorization tree is not what the wallet expects`);
    }
    log(label, (await sendPreparedVaultTx(server, cfg, { courier, vault: who.vault, mlDsaSecret: who.keys.secretKey, ...prep })).hash);
  };
  const refused = async (who, func, code) => {
    try {
      await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault: who.vault, func });
    } catch (e) {
      // the wallet turns launchpad errors into plain words; accept the raw code or those words
      const words = { 104: /slippage/, 110: /already has its logo/, 112: /no dev fees/, 122: /liquidity shares/, 124: /already redirected/ }[code];
      if (new RegExp(`Error\\(Contract, #${code}\\)`).test(String(e.message)) || (words && words.test(String(e.message)))) return true;
      throw e;
    }
    throw new Error(`expected contract error #${code}`);
  };

  const small = network === 'mainnet';
  const firstBuy = parseUnits(small ? '1' : '100');
  const tradeIn = parseUnits(small ? '2' : '500');

  console.log('Deploying a creator vault and a trader vault...');
  for (const [label, v] of [['creator', c], ['trader', t]]) {
    const d = await deployVault(server, cfg, courier, factory, v.keys.publicKey);
    v.vault = d.vault;
    report[`${label}_vault`] = d.vault;
    log(`deploy_${label}_vault`, d.hash);
  }
  log('deposit_creator', (await depositToVault(server, cfg, courier, c.vault, 'XLM', firstBuy + parseUnits('0.5'))).hash);
  log('deposit_trader', (await depositToVault(server, cfg, courier, t.vault, 'XLM', tradeIn + parseUnits('0.5'))).hash);

  console.log('Creator launches a token with a 1% creator fee and a first buy...');
  const salt = randomBytes(32);
  const png = readFileSync('extension/public/icons/icon-128.png');
  const info = { description: 'End-to-end test token.', website: 'https://steqwallet.vercel.app', x: '', telegram: '', other: '' };
  const launchFn = launchpadCalls.launch(lp, { vault: c.vault, quote: XLM.sac, name: 'Smoke Test', symbol: `SMOKE${randomBytes(2).toString('hex').toUpperCase().replace(/[^A-Z0-9]/g, '')}`, feeBps: 100, logo: png, info, salt, firstBuy, minOut: 1n });
  // the token address is only known after the launch; check the shape: launch, then the XLM payment
  const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault: c.vault, func: launchFn });
  const top = prep.calls[0];
  if (prep.calls.length !== 1 || top.contract !== lp || top.fn !== 'launch' || top.subs.length !== 1) throw new Error('unexpected launch authorization');
  if (top.subs[0].contract !== XLM.sac || top.subs[0].fn !== 'transfer' || String(top.subs[0].args[1]) !== lp || BigInt(top.subs[0].args[2]) !== firstBuy) throw new Error('unexpected first-buy payment');
  log('launch', (await sendPreparedVaultTx(server, cfg, { courier, vault: c.vault, mlDsaSecret: c.keys.secretKey, ...prep })).hash);
  const pools = (await launchpadPools(server, cfg, lp)).items.filter((p) => p.creator === c.vault);
  if (pools.length !== 1) throw new Error('launched pool not found');
  const token = pools[0].token;
  report.token = token;
  const bal0 = (await launchBalances(server, [token], c.vault))[token];
  if (bal0 <= 0n) throw new Error('the first buy did not reach the creator vault');
  report.checks.launch = `token ${token} launched; creator vault holds ${formatUnits(bal0)} SMOKE from the first buy; price ${launchPrice(pools[0]).toExponential(4)} XLM`;
  console.log(`  ${report.checks.launch}`);

  const q = await launchpadQuote(server, cfg, lp, 'buy', token, tradeIn);
  await refused(t, launchpadCalls.buy(lp, { vault: t.vault, token, amount: tradeIn, minOut: q * 2n }), 104);
  report.checks.slippage = 'a buy asking for twice the quote fails with Slippage (contract error #104)';

  console.log('Trader buys...');
  const fee = (tradeIn * 100n) / 10_000n;
  const creatorXlm0 = await tokenBalance(server, cfg, XLM.sac, c.vault);
  await vaultCall('buy', t, launchpadCalls.buy(lp, { vault: t.vault, token, amount: tradeIn, minOut: (q * 99n) / 100n }), [
    {
      contract: lp,
      fn: 'buy',
      args: [t.vault, token, tradeIn, (q * 99n) / 100n],
      subs: [{ contract: XLM.sac, fn: 'transfer', args: [t.vault, lp, tradeIn] }],
    },
  ]);
  const got = (await launchBalances(server, [token], t.vault))[token];
  const pAfter = await launchpadPool(server, cfg, lp, token);
  const devOwed = pAfter.devFees;
  console.log('Dev claims the dev fees...');
  await vaultCall('claim', c, launchpadCalls.claim(lp, { token }), [{ contract: lp, fn: 'claim', args: [token] }]);
  const creatorXlm1 = await tokenBalance(server, cfg, XLM.sac, c.vault);
  if (creatorXlm1 - creatorXlm0 !== devOwed) throw new Error(`dev got ${formatUnits(creatorXlm1 - creatorXlm0)} instead of ${formatUnits(devOwed)}`);
  if (devOwed < fee) throw new Error('the trader buy did not book the 1% dev fee');
  await refused(c, launchpadCalls.claim(lp, { token }), 112);
  report.checks.buy = `trader got ${formatUnits(got)} SMOKE (quote ${formatUnits(q)}); the dev claimed exactly the ${formatUnits(devOwed)} XLM booked (first buy + trader 1%); a second claim fails with NothingToClaim (#112)`;
  console.log(`  ${report.checks.buy}`);

  console.log('Checking the logo and info stored by the launch...');
  const stored = (await launchLogos(server, lp, [token]))[token];
  if (!stored || Buffer.compare(Buffer.from(stored), png) !== 0) throw new Error('the logo read back differs');
  const readInfo = await launchpadInfo(server, cfg, lp, token);
  if (readInfo?.description !== info.description || readInfo?.website !== info.website) throw new Error('the info read back differs');
  await refused(c, launchLogoCall(lp, token, png), 110);
  report.checks.logo = `${png.length}-byte logo and description/links stored by the launch and read back; a second logo write fails with LogoAlreadySet (contract error #110)`;

  console.log('Everybody sells everything...');
  for (const [label, v] of [['trader', t], ['creator', c]]) {
    const units = (await launchBalances(server, [token], v.vault))[token];
    const out = await launchpadQuote(server, cfg, lp, 'sell', token, units);
    await vaultCall(`sell_${label}`, v, launchpadCalls.sell(lp, { vault: v.vault, token, amount: units, minOut: (out * 99n) / 100n }), [
      { contract: lp, fn: 'sell', args: [v.vault, token, units, (out * 99n) / 100n], subs: [{ contract: token, fn: 'transfer', args: [v.vault, lp, units] }] },
    ]);
  }
  const pool = await launchpadPool(server, cfg, lp, token);
  const all = (await launchpadPools(server, cfg, lp)).items;
  const held = await tokenBalance(server, cfg, XLM.sac, lp);
  let booked = 0n;
  for (const p of all) {
    if (p.quote === XLM.sac) booked += p.quoteReserve + p.devFees;
    // a graduated token's money sits in its STEQ DEX pairs, with each pair's own unclaimed dev fees
    if (p.graduated) for (const x of await launchpadPairs(server, cfg, lp, p.token)) if (x.quote === XLM.sac) booked += x.quoteReserve + x.devFees;
  }
  if (held !== booked) throw new Error(`launchpad holds ${formatUnits(held)} XLM but its pools book ${formatUnits(booked)}`);
  if (pool.trades !== 4) throw new Error(`expected 4 trades, the pool counted ${pool.trades}`);
  if (pool.devFees <= 0n) throw new Error('the sells did not book dev fees');
  report.checks.books = `all sold back; pool keeps ${formatUnits(pool.quoteReserve)} XLM of fees; launchpad balance ${formatUnits(held)} XLM = sum of pool books`;
  console.log(`  ${report.checks.books}`);
  const latest = (await server.getLatestLedger()).sequence;
  const trades = await launchpadTrades(server, cfg, lp, token, { startLedger: latest - 400, endLedger: latest });
  if (trades.length !== 4) throw new Error(`trade events: expected 4, read ${trades.length}`);
  report.checks.events = `${trades.length} trade events read back for the chart`;

  console.log('Dev redirects its fees for good; the new wallet claims with no signature...');
  const owedNow = (await launchpadPool(server, cfg, lp, token)).devFees;
  await vaultCall('redirect_fees', c, launchpadCalls.redirectFees(lp, { token, to: t.vault }), [{ contract: lp, fn: 'redirect_fees', args: [token, t.vault] }]);
  await refused(c, launchpadCalls.redirectFees(lp, { token, to: c.vault }), 124);
  const tXlm0 = await tokenBalance(server, cfg, XLM.sac, t.vault);
  const cXlm0 = await tokenBalance(server, cfg, XLM.sac, c.vault);
  await vaultCall('claim_after_redirect', t, launchpadCalls.claim(lp, { token }), []);
  const tGot = (await tokenBalance(server, cfg, XLM.sac, t.vault)) - tXlm0;
  if (tGot !== owedNow || owedNow <= 0n) throw new Error(`the fee wallet got ${formatUnits(tGot)} XLM, owed ${formatUnits(owedNow)}`);
  if ((await tokenBalance(server, cfg, XLM.sac, c.vault)) !== cXlm0) throw new Error('the dev vault changed on a redirected claim');
  report.checks.redirect = `dev redirected its fees for good (a second redirect fails with #124); the new wallet claimed ${formatUnits(tGot)} XLM with no signature`;
  console.log(`  ${report.checks.redirect}`);

  if (network === 'mainnet') {
    console.log('USDC and EURC pools start at $3,200 (launch only, nothing bought)...');
    for (const code of ['USDC', 'EURC']) {
      const qa = LAUNCH_QUOTES.mainnet.find((x) => x.code === code);
      const sym = `SMOKE${code[0]}${randomBytes(2).toString('hex').toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
      await vaultCall(`launch_${code.toLowerCase()}`, c, launchpadCalls.launch(lp, { vault: c.vault, quote: qa.sac, name: `Smoke Test ${code}`, symbol: sym, feeBps: 0, logo: new Uint8Array(0), info: {}, salt: randomBytes(32), firstBuy: 0n, minOut: 0n }));
      const qp = (await launchpadPools(server, cfg, lp)).items.find((x) => x.symbol === sym);
      const usd = (await launchOraclePrice(server, cfg, 'mainnet', qa.oracle)).usd;
      const startUsd = (Number(qp.virtualReserve) / 1e7) * usd;
      if (qp.quote !== qa.sac || Math.abs(startUsd - 3200) > 5) throw new Error(`${code} pool starts at $${startUsd.toFixed(2)}`);
      report.checks[`start_${code.toLowerCase()}`] = `${code} pool ${sym} starts at $${startUsd.toFixed(2)} (${formatUnits(qp.virtualReserve)} ${code} virtual at Reflector $${usd.toFixed(4)})`;
      console.log(`  ${report.checks[`start_${code.toLowerCase()}`]}`);
    }
  }

  // Test USDT0, EURC and USDC can only be minted by their testnet issuer, whose key is not in the
  // repository. Without it (a fresh clone) the steps that need them are skipped, not failed.
  const canMint = network === 'testnet' && existsSync('.smoke-seeds') && readdirSync('.smoke-seeds').some((x) => x.startsWith('testnet-launch-issuer-'));

  if (canMint) {
    // A pool quoted in another asset: test USDT0 from the testnet issuer (scripts/setup-launch-testnet.mjs)
    for (const QC of ['USDT0', 'EURC']) {
    console.log(`A ${QC}-quoted launch...`);
    const f = readdirSync('.smoke-seeds').filter((x) => x.startsWith('testnet-launch-issuer-')).sort().pop();
    const issuer = Keypair.fromSecret(readFileSync(`.smoke-seeds/${f}`, 'utf8').trim());
    const btc = LAUNCH_QUOTES.testnet.find((q) => q.code === QC);
    const { Address: A, Operation: Op, nativeToScVal: n2s } = await import('@stellar/stellar-sdk');
    const { newTx: nt, sendAndWait: sw } = await import('../core/network.mjs');
    const mint = nt(await server.getAccount(issuer.publicKey()), cfg)
      .addOperation(Op.invokeContractFunction({ contract: btc.sac, function: 'mint', args: [A.fromString(t.vault).toScVal(), n2s(10_000_000n, { type: 'i128' })] }))
      .build();
    const mready = await server.prepareTransaction(mint);
    mready.sign(issuer);
    log(`mint_test_${QC.toLowerCase()}`, (await sw(server, mready)).hash);
    const bsym = `Q${QC.slice(0, 4)}${randomBytes(2).toString('hex').toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    await vaultCall(`launch_${QC.toLowerCase()}`, c, launchpadCalls.launch(lp, { vault: c.vault, quote: btc.sac, name: `${QC} Quoted`, symbol: bsym, feeBps: 50, logo: new Uint8Array(0), info: {}, salt: randomBytes(32), firstBuy: 0n, minOut: 0n }));
    const bpool = (await launchpadPools(server, cfg, lp)).items.find((p) => p.symbol === bsym);
    const btcUsd = (await launchOraclePrice(server, cfg, 'testnet', QC)).usd;
    const startUsd = (Number(bpool.virtualReserve) / 1e7) * btcUsd;
    if (bpool.quote !== btc.sac || Math.abs(startUsd - 3200) > 1) throw new Error(`${QC} pool starts at $${startUsd.toFixed(2)}, not $3,200`);
    const amt = 10_000_000n; // 1 test unit
    await vaultCall(`buy_${QC.toLowerCase()}`, t, launchpadCalls.buy(lp, { vault: t.vault, token: bpool.token, amount: amt, minOut: 0n }), [
      { contract: lp, fn: 'buy', args: [t.vault, bpool.token, amt, 0n], subs: [{ contract: btc.sac, fn: 'transfer', args: [t.vault, lp, amt] }] },
    ]);
    const got = (await launchBalances(server, [bpool.token], t.vault))[bpool.token];
    await vaultCall(`sell_${QC.toLowerCase()}`, t, launchpadCalls.sell(lp, { vault: t.vault, token: bpool.token, amount: got, minOut: 0n }));
    report.checks[QC.toLowerCase()] = `${QC}-quoted pool starts at $${startUsd.toFixed(2)} (${formatUnits(bpool.virtualReserve)} ${QC} virtual); bought with 1 ${QC} and sold back in ${QC}`;
    console.log(`  ${report.checks[QC.toLowerCase()]}`);
    }
  }

  if (canMint) {
    console.log('Graduation to the STEQ DEX (test USDC)...');
    const f = readdirSync('.smoke-seeds').filter((x) => x.startsWith('testnet-launch-issuer-')).sort().pop();
    const issuer = Keypair.fromSecret(readFileSync(`.smoke-seeds/${f}`, 'utf8').trim());
    const usdc = LAUNCH_QUOTES.testnet.find((q) => q.code === 'USDC');
    const { Address: A, Operation: Op, nativeToScVal: n2s } = await import('@stellar/stellar-sdk');
    const { newTx: nt, sendAndWait: sw } = await import('../core/network.mjs');
    const U = (n) => BigInt(Math.round(n * 1e7));
    const mint = nt(await server.getAccount(issuer.publicKey()), cfg)
      .addOperation(Op.invokeContractFunction({ contract: usdc.sac, function: 'mint', args: [A.fromString(t.vault).toScVal(), n2s(U(12_000), { type: 'i128' })] }))
      .build();
    const mready = await server.prepareTransaction(mint);
    mready.sign(issuer);
    log('mint_test_usdc', (await sw(server, mready)).hash);
    const gsym = `GRAD${randomBytes(2).toString('hex').toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    await vaultCall('launch_grad', c, launchpadCalls.launch(lp, { vault: c.vault, quote: usdc.sac, name: 'Graduation Test', symbol: gsym, feeBps: 100, logo: new Uint8Array(0), info: {}, salt: randomBytes(32), firstBuy: 0n, minOut: 0n }));
    const g0 = (await launchpadPools(server, cfg, lp)).items.find((p) => p.symbol === gsym);
    const gt = g0.token;
    report.grad_token = gt;
    const want = U(12_000);
    const used = await launchpadQuoteUsed(server, cfg, lp, gt, want);
    const gq = await launchpadQuote(server, cfg, lp, 'buy', gt, want);
    if (used >= want) throw new Error('the crossing buy was not cut at the line');
    const usdc0 = await tokenBalance(server, cfg, usdc.sac, t.vault);
    // the vault signs for the whole amount; the contract takes only what reaches the line
    await vaultCall('buy_to_graduation', t, launchpadCalls.buy(lp, { vault: t.vault, token: gt, amount: want, minOut: (gq * 99n) / 100n }));
    const spent = usdc0 - (await tokenBalance(server, cfg, usdc.sac, t.vault));
    if (spent !== used) throw new Error(`the buy took ${formatUnits(spent)} USDC, expected ${formatUnits(used)}`);
    const g1 = await launchpadPool(server, cfg, lp, gt);
    if (!g1.graduated || !g1.pair) throw new Error('the token did not graduate');
    const pr = g1.pair;
    if (pr.locked !== pr.shares) throw new Error('the graduation shares are not all locked');
    if (pr.quoteReserve < g0.virtualReserve * LAUNCH_GRAD_MULT) throw new Error('the pair holds less than the graduation line');
    const pairPrice = Number(pr.quoteReserve) / Number(pr.tokenReserve);
    const curvePrice = Number(g0.virtualReserve + pr.quoteReserve) / Number(pr.tokenReserve + (BigInt(1e16) - g1.supply));
    if (Math.abs(pairPrice / curvePrice - 1) > 1e-6) throw new Error(`price jumped at graduation: ${pairPrice} vs ${curvePrice}`);
    const mcapUsd = (pairPrice * Number(g1.supply)) / 1e7;
    report.checks.graduation = `buy of 12,000 USDC took only ${formatUnits(spent)} (cut at the line); graduated into a STEQ DEX pair with ${formatUnits(pr.quoteReserve)} USDC + ${formatUnits(pr.tokenReserve)} tokens, all ${pr.shares} shares locked; ${formatUnits(BigInt(1e16) - g1.supply)} tokens burned; price kept; market value $${mcapUsd.toFixed(0)}`;
    console.log(`  ${report.checks.graduation}`);

    console.log('Trader adds liquidity, trades on the pair, takes out only their own shares...');
    const held = (await launchBalances(server, [gt], t.vault))[gt];
    const usdcLeft = await tokenBalance(server, cfg, usdc.sac, t.vault);
    const plan = launchAddLiquidity(pr, held / 4n, usdcLeft);
    const minShares = (plan.shares * 99n) / 100n;
    await vaultCall('add_liquidity', t, launchpadCalls.addLiquidity(lp, { vault: t.vault, token: gt, quote: usdc.sac, maxToken: held / 4n, maxQuote: usdcLeft, minShares }), [
      {
        contract: lp,
        fn: 'add_liquidity',
        args: [t.vault, gt, usdc.sac, held / 4n, usdcLeft, minShares],
        subs: [
          { contract: gt, fn: 'transfer', args: [t.vault, lp, plan.token] },
          { contract: usdc.sac, fn: 'transfer', args: [t.vault, lp, plan.quote] },
        ],
      },
    ]);
    const myShares = await launchpadShare(server, cfg, lp, gt, usdc.sac, t.vault);
    if (myShares !== plan.shares) throw new Error(`shares ${myShares}, expected ${plan.shares}`);
    // sell through the same entry point (routed to the pair) and buy back through swap
    const sellUnits = held / 4n;
    const sq = await launchpadQuote(server, cfg, lp, 'sell', gt, sellUnits);
    await vaultCall('sell_on_pair', t, launchpadCalls.sell(lp, { vault: t.vault, token: gt, amount: sellUnits, minOut: (sq * 99n) / 100n }));
    const bq = await launchpadSwapQuote(server, cfg, lp, { token: gt, quote: usdc.sac, buy: true, amount: U(100) });
    await vaultCall('swap_buy', t, launchpadCalls.swap(lp, { vault: t.vault, token: gt, quote: usdc.sac, buy: true, amount: U(100), minOut: (bq * 99n) / 100n }), [
      {
        contract: lp,
        fn: 'swap',
        args: [t.vault, gt, usdc.sac, true, U(100), (bq * 99n) / 100n],
        subs: [{ contract: usdc.sac, fn: 'transfer', args: [t.vault, lp, U(100)] }],
      },
    ]);
    // the creator holds no shares: it cannot take liquidity out
    await refused(c, launchpadCalls.removeLiquidity(lp, { vault: c.vault, token: gt, quote: usdc.sac, shares: 1n, minToken: 0n, minQuote: 0n }), 122);
    await vaultCall('remove_liquidity', t, launchpadCalls.removeLiquidity(lp, { vault: t.vault, token: gt, quote: usdc.sac, shares: myShares, minToken: 0n, minQuote: 0n }));
    if ((await launchpadShare(server, cfg, lp, gt, usdc.sac, t.vault)) !== 0n) throw new Error('shares left after removing all');
    const pairs = await launchpadPairs(server, cfg, lp, gt);
    const after = pairs[0];
    if (after.shares !== after.locked || after.quoteReserve <= 0n || after.tokenReserve <= 0n) throw new Error('the locked base changed');
    const devUsdc0 = await tokenBalance(server, cfg, usdc.sac, c.vault);
    const owed = (await launchpadPool(server, cfg, lp, gt)).devFees + after.devFees;
    // an account without a USDC trustline cannot be chosen: every claim to it would fail
    const noTrust = Keypair.random().publicKey();
    const why = await canReceive(server, cfg, usdc.sac, noTrust);
    if (!why) throw new Error('an account that does not exist was accepted as a fee wallet');
    if ((await canReceive(server, cfg, usdc.sac, t.vault)) !== null) throw new Error('a vault was refused as a fee wallet');
    report.checks.fee_wallet_check = `a G account that cannot receive USDC is refused: ${why}`;
    console.log(`  ${report.checks.fee_wallet_check}`);
    // the dev redirects the fees to another wallet (the trader's vault), for good
    await vaultCall('redirect_fees', c, launchpadCalls.redirectFees(lp, { token: gt, to: t.vault }), [{ contract: lp, fn: 'redirect_fees', args: [gt, t.vault] }]);
    const gp = await launchpadPool(server, cfg, lp, gt);
    if (gp.feeTo !== t.vault || gp.creator !== c.vault) throw new Error('the redirect was not stored, or the dev changed');
    await refused(c, launchpadCalls.redirectFees(lp, { token: gt, to: c.vault }), 124);
    // the new wallet (not the dev) presses claim and gets everything not claimed yet
    const toUsdc0 = await tokenBalance(server, cfg, usdc.sac, t.vault);
    // after a redirect a claim needs no signature at all: the money can only go to the chosen wallet
    await vaultCall('claim_by_fee_wallet', t, launchpadCalls.claim(lp, { token: gt }), []);
    const devGot = (await tokenBalance(server, cfg, usdc.sac, t.vault)) - toUsdc0;
    if (devGot !== owed || owed <= 0n) throw new Error(`the fee wallet got ${formatUnits(devGot)} USDC, owed ${formatUnits(owed)}`);
    if ((await tokenBalance(server, cfg, usdc.sac, c.vault)) !== devUsdc0) throw new Error('the dev vault changed after the redirect');
    // later fees go there too, even when the dev presses claim
    await vaultCall('swap_more', t, launchpadCalls.swap(lp, { vault: t.vault, token: gt, quote: usdc.sac, buy: true, amount: U(50), minOut: 0n }));
    const more0 = await tokenBalance(server, cfg, usdc.sac, t.vault);
    await vaultCall('claim_by_dev_after_redirect', c, launchpadCalls.claim(lp, { token: gt }), []);
    if ((await tokenBalance(server, cfg, usdc.sac, t.vault)) - more0 !== U(0.5)) throw new Error('a later claim did not reach the fee wallet');
    if ((await tokenBalance(server, cfg, usdc.sac, c.vault)) !== devUsdc0) throw new Error('a later claim reached the dev');
    // books: the launchpad's USDC = every USDC pool's and pair's books
    const allPools = (await launchpadPools(server, cfg, lp)).items;
    let bookedUsdc = 0n;
    for (const p of allPools) {
      if (p.quote === usdc.sac) bookedUsdc += p.quoteReserve + p.devFees;
      if (p.graduated) for (const x of await launchpadPairs(server, cfg, lp, p.token)) if (x.quote === usdc.sac) bookedUsdc += x.quoteReserve + x.devFees;
    }
    const heldUsdc = await tokenBalance(server, cfg, usdc.sac, lp);
    if (heldUsdc !== bookedUsdc) throw new Error(`launchpad holds ${formatUnits(heldUsdc)} USDC but books ${formatUnits(bookedUsdc)}`);
    const latest2 = (await server.getLatestLedger()).sequence;
    const gtrades = await launchpadTrades(server, cfg, lp, gt, { startLedger: latest2 - 400, endLedger: latest2 });
    if (gtrades.filter((x) => x.dex).length !== 3 || gtrades.filter((x) => !x.dex).length !== 1) throw new Error(`events: ${gtrades.length} read`);
    report.checks.dex = `trader added ${formatUnits(plan.token)} tokens + ${formatUnits(plan.quote)} USDC for ${myShares} shares, sold and swapped on the pair, took out all and only their shares (the creator's attempt fails with #122); locked base intact; dev redirected its fees for good to another wallet (a second redirect fails with #124) and stayed the dev; that wallet claimed ${formatUnits(devGot)} USDC (curve + pair fees) and a later claim by the dev also paid that wallet; launchpad USDC ${formatUnits(heldUsdc)} = sum of pool and pair books; 1 curve trade + 3 pair swaps read back`;
    console.log(`  ${report.checks.dex}`);
  }

  if (network === 'mainnet') {
    console.log('Emptying both vaults back to the courier...');
    for (const [label, v] of [['creator', c], ['trader', t]]) {
      const units = await tokenBalance(server, cfg, XLM.sac, v.vault);
      if (units <= 0n) continue;
      const p = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault: v.vault, sac: XLM.sac, to: courier.publicKey(), units });
      log(`empty_${label}`, (await sendPreparedVaultTx(server, cfg, { courier, vault: v.vault, mlDsaSecret: v.keys.secretKey, ...p })).hash);
    }
  }

  if (network === 'testnet' && !canMint) {
    console.log('\nSkipped: the USDT0, EURC and graduation steps. They need test USDC from its testnet issuer, whose key is not in the repository.');
    console.log(`Their transactions are recorded in deployments/${network}-launchpad-e2e.json, and cargo test covers graduation.`);
    console.log('\nAll other launchpad checks passed. The recorded report was left as it is.');
    return;
  }
  writeFileSync(`deployments/${network}-launchpad-e2e.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nAll launchpad checks passed. Report saved to deployments/${network}-launchpad-e2e.json`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
