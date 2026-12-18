// Mainnet check of "bring your Freighter wallet": an ordinary G account (the kind a
// SEP-0005 wallet such as Freighter makes) becomes a STEQ courier, gets a vault, and
// one sweep moves everything it holds into the ML-DSA-87 vault.
//
//   npm run smoke:migrate     (node scripts/smoke-migrate.mjs)
//
// Needs a funded mainnet account in .env as SMOKE_COURIER_SECRET_MAINNET (about 7 XLM).
// In the extension the G account comes from the imported 12 or 24 words (SEP-0005
// account 0, checked against the SEP-0005 test vector in core/keys.test.mjs); here the
// account's secret stands in for it and the vault key comes from a fresh seed.
//   1. the old wallet holds XLM and buys a little USDC, like a real wallet would
//   2. deploy the vault (the old account pays, as the courier)
//   3. sweepCourier: every token, then the spare XLM, into the vault
//   4. put everything back: vault to account (ML-DSA-87 signed), USDC sold, trustline closed
//
// Results go to deployments/mainnet-migrate-smoke.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair, Operation, Asset } from '@stellar/stellar-sdk';
import { freshSmokeSeed } from './smoke-seed.mjs';
import { connect } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import {
  knownAssets,
  balances,
  deployVault,
  addCourierTrustline,
  courierSubmit,
  sweepCourier,
  prepareVaultTransfer,
  sendPreparedVaultTx,
  formatUnits,
} from '../core/wallet.mjs';

const secret = process.env.SMOKE_COURIER_SECRET_MAINNET;
if (!secret) {
  console.error('no SMOKE_COURIER_SECRET_MAINNET in .env');
  process.exit(1);
}

const { server, cfg } = await connect('mainnet');
const { factory } = JSON.parse(readFileSync('deployments/mainnet.json', 'utf8'));
const old = Keypair.fromSecret(secret);
const owner = deriveVaultKeys(freshSmokeSeed('smoke-migrate'), 0);
const T = Object.fromEntries(knownAssets(cfg).map((a) => [a.code, a]));
const report = { network: 'mainnet', factory, oldWallet: old.publicKey(), at: new Date().toISOString(), tx: {}, before: {}, moved: {}, vaultAfter: {} };
const log = (label, hash) => {
  report.tx[label] = hash;
  console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
};
const nonZero = (list) => Object.fromEntries(list.filter((b) => b.units > 0n).map((b) => [b.code, formatUnits(b.units, b.decimals)]));

console.log(`Old wallet ${old.publicKey()}`);
console.log('It opens a USDC trustline and buys USDC with 1 XLM...');
log('old_trustline', (await addCourierTrustline(server, cfg, old, 'USDC')).hash);
log(
  'old_buy_usdc',
  (
    await courierSubmit(
      server,
      cfg,
      old,
      Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: '1', destination: old.publicKey(), destAsset: T.USDC.asset, destMin: '0.01', path: [] }),
      { classic: true },
    )
  ).hash,
);
report.before = nonZero(await balances(server, cfg, old.publicKey()));
console.log('  holds', report.before);

console.log('Deploying its quantum-safe vault...');
const d = await deployVault(server, cfg, old, factory, owner.publicKey);
report.vault = d.vault;
log('deploy_vault', d.hash);
console.log(`  vault ${d.vault}`);

console.log('Move everything: one sweep from the old account into the vault...');
const moved = await sweepCourier(server, cfg, old, d.vault);
for (const m of moved) {
  report.moved[m.code] = formatUnits(m.units, m.decimals);
  log(`sweep_${m.code.toLowerCase()}`, m.hash);
}
report.vaultAfter = nonZero(await balances(server, cfg, d.vault));
report.oldAfter = nonZero(await balances(server, cfg, old.publicKey()));
console.log('  vault now holds', report.vaultAfter, '| old account keeps', report.oldAfter);
for (const [code, amount] of Object.entries(report.moved)) {
  if (report.vaultAfter[code] !== amount) throw new Error(`${code}: moved ${amount} but the vault holds ${report.vaultAfter[code]}`);
}

console.log('Putting everything back (vault to account, ML-DSA-87 signed)...');
for (const b of (await balances(server, cfg, d.vault)).filter((x) => x.units > 0n && x.code !== 'XLM').concat((await balances(server, cfg, d.vault)).filter((x) => x.units > 0n && x.code === 'XLM'))) {
  const p = await prepareVaultTransfer(server, cfg, { courierPub: old.publicKey(), vault: d.vault, sac: b.sac, to: old.publicKey(), units: b.units });
  log(`back_${b.code.toLowerCase()}`, (await sendPreparedVaultTx(server, cfg, { courier: old, vault: d.vault, mlDsaSecret: owner.secretKey, ...p })).hash);
}
const usdc = (await balances(server, cfg, old.publicKey())).find((b) => b.code === 'USDC').units;
if (usdc > 0n) {
  log(
    'old_sell_usdc',
    (
      await courierSubmit(
        server,
        cfg,
        old,
        Operation.pathPaymentStrictSend({ sendAsset: T.USDC.asset, sendAmount: formatUnits(usdc, 7), destination: old.publicKey(), destAsset: Asset.native(), destMin: '0.0000001', path: [] }),
        { classic: true },
      )
    ).hash,
  );
}
log('old_close_trustline', (await courierSubmit(server, cfg, old, Operation.changeTrust({ asset: T.USDC.asset, limit: '0' }), { classic: true })).hash);
report.end = nonZero(await balances(server, cfg, old.publicKey()));
console.log('  old account ends with', report.end);

writeFileSync('deployments/mainnet-migrate-smoke.json', JSON.stringify(report, null, 2) + '\n');
console.log('\nAll checks passed. Report saved to deployments/mainnet-migrate-smoke.json');
