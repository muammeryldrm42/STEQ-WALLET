// Small-amount mainnet check of swaps through Aquarius or Phoenix, signed by a vault.
//
//   npm run smoke:aquarius    (node scripts/smoke-dex.mjs aquarius)
//   npm run smoke:phoenix     (node scripts/smoke-dex.mjs phoenix)
//   npm run smoke:sushi       (node scripts/smoke-dex.mjs sushi)
//
// Needs a funded mainnet courier in .env as SMOKE_COURIER_SECRET_MAINNET (about 10 XLM).
//   1. derive an ML-DSA-65 key from a fresh random seed and deploy its vault
//   2. courier deposits 4 XLM into the vault
//   3. aquarius: 1 XLM to USDT0 (XLM -> USDC -> USDT0, swap_chained) and back,
//      then 0.5 XLM to AQUA (direct pool) and back
//      phoenix: 1 XLM to USDC and back, then 0.5 XLM to EURC and back
//      sushi: 1 XLM to USDC and back, then 0.5 XLM to BLNT and back (swap_exact_input)
//   4. empty the vault back to the courier
//
// Results go to deployments/mainnet-<venue>-smoke.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { connect } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import {
  knownAssets,
  deployVault,
  depositToVault,
  prepareVaultTransfer,
  sendPreparedVaultTx,
  quoteSwap,
  prepareVaultSwap,
  tokenBalance,
  formatUnits,
  parseUnits,
} from '../core/wallet.mjs';

const venue = process.argv[2] ?? 'aquarius';
const PLAN = {
  aquarius: [['XLM', 'USDT0', '1'], ['XLM', 'AQUA', '0.5']],
  phoenix: [['XLM', 'USDC', '1'], ['XLM', 'EURC', '0.5']],
  sushi: [['XLM', 'USDC', '1'], ['XLM', 'BLNT', '0.5']],
};
if (!PLAN[venue]) {
  console.error('usage: node scripts/smoke-dex.mjs aquarius|phoenix|sushi');
  process.exit(1);
}
const secret = process.env.SMOKE_COURIER_SECRET_MAINNET;
if (!secret) {
  console.error('no SMOKE_COURIER_SECRET_MAINNET in .env');
  process.exit(1);
}

async function main() {
  const { server, cfg } = await connect('mainnet');
  const { factory } = JSON.parse(readFileSync('deployments/mainnet.json', 'utf8'));
  const courier = Keypair.fromSecret(secret);
  const owner = deriveVaultKeys(randomBytes(64), 0);
  const assets = knownAssets(cfg);
  const T = Object.fromEntries(assets.map((a) => [a.code, a]));
  const code = (sac) => assets.find((a) => a.sac === sac)?.code ?? sac;
  const report = { network: 'mainnet', factory, courier: courier.publicKey(), at: new Date().toISOString(), tx: {}, swaps: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };

  console.log('Deploying a vault through the factory...');
  const d = await deployVault(server, cfg, courier, factory, owner.publicKey);
  report.vault = d.vault;
  log('deploy_vault', d.hash);
  console.log(`  vault ${d.vault}`);

  console.log('Courier deposits 4 XLM into the vault...');
  log('deposit', (await depositToVault(server, cfg, courier, d.vault, 'XLM', parseUnits('4'))).hash);

  async function venueSwap(label, from, to, units) {
    const q = await quoteSwap(server, cfg, { fromSac: from.sac, toSac: to.sac, units, venues: [venue] });
    const before = await tokenBalance(server, cfg, to.sac, d.vault);
    const p = await prepareVaultSwap(server, cfg, {
      courierPub: courier.publicKey(),
      vault: d.vault,
      fromSac: from.sac,
      toSac: to.sac,
      units,
      minOut: (q.out * 9900n) / 10000n,
      deadlineSec: Math.floor(Date.now() / 1000) + 300,
      path: q.path,
      venue: q.venue,
      chain: q.chain,
      fees: q.fees,
    });
    log(label, (await sendPreparedVaultTx(server, cfg, { courier, vault: d.vault, mlDsaSecret: owner.secretKey, ...p })).hash);
    const got = (await tokenBalance(server, cfg, to.sac, d.vault)) - before;
    report.swaps[label] = { venue: q.venue, route: q.path.map(code), in: formatUnits(units), quoted: formatUnits(q.out), received: formatUnits(got) };
    console.log(`  ${q.path.map(code).join(' -> ')}: quoted ${formatUnits(q.out)} ${to.code}, received ${formatUnits(got)} ${to.code}`);
    return got;
  }

  const name = { aquarius: 'Aquarius', phoenix: 'Phoenix', sushi: 'SushiSwap v3' }[venue];
  for (const [a, b, amount] of PLAN[venue]) {
    console.log(`Swapping ${amount} ${a} to ${b} through ${name}...`);
    const got = await venueSwap(`${venue}_${a}_${b}`.toLowerCase(), T[a], T[b], parseUnits(amount));
    console.log(`Swapping the ${b} back to ${a} through ${name}...`);
    await venueSwap(`${venue}_${b}_${a}`.toLowerCase(), T[b], T[a], got);
  }

  console.log('Emptying the vault back to the courier...');
  const rest = await tokenBalance(server, cfg, T.XLM.sac, d.vault);
  const back = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault: d.vault, sac: T.XLM.sac, to: courier.publicKey(), units: rest });
  log('empty_vault', (await sendPreparedVaultTx(server, cfg, { courier, vault: d.vault, mlDsaSecret: owner.secretKey, ...back })).hash);
  console.log(`  returned ${formatUnits(rest)} XLM`);

  writeFileSync(`deployments/mainnet-${venue}-smoke.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nAll checks passed. Report saved to deployments/mainnet-${venue}-smoke.json`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
