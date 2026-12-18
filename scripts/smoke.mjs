// Small-amount smoke test on a live network, using the deployer account as the courier.
// Meant for mainnet, where there is no friendbot:
//
//   npm run smoke:mainnet
//
//   1. derive an ML-DSA-87 key from a fresh random seed
//   2. deploy its vault through the factory in deployments/<network>.json
//   3. courier deposits 3 XLM into the vault (SMOKE_DEPOSIT_XLM to change it)
//   4. ML-DSA-87 signed transfer of 1 XLM out of the vault
//   5. replaying that signed authorization must be refused
//   6. swap 0.5 XLM to USDC on Soroswap, then all of that USDC back to XLM
//   7. empty the vault back to the courier, so nothing is left behind
//
// Results go to deployments/<network>-smoke.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair, Operation, xdr } from '@stellar/stellar-sdk';
import { freshSmokeSeed } from './smoke-seed.mjs';
import { connect, newTx, sendAndWait } from '../core/network.mjs';
import { deriveVaultKeys, signVaultEntries, SIGNATURE_TTL_LEDGERS } from '../core/steq-core.mjs';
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

const network = process.argv[2] ?? 'mainnet';
const secret = network === 'mainnet' ? (process.env.SMOKE_COURIER_SECRET_MAINNET || process.env.DEPLOYER_SECRET_MAINNET) : process.env.DEPLOYER_SECRET_TESTNET;
if (!secret) {
  console.error(`no deployer key for ${network} in .env (run npm run deploy:${network} first)`);
  process.exit(1);
}

async function main() {
  const { server, cfg } = await connect(network);
  const { factory } = JSON.parse(readFileSync(`deployments/${network}.json`, 'utf8'));
  const courier = Keypair.fromSecret(secret);
  const owner = deriveVaultKeys(freshSmokeSeed('smoke'), 0);
  const [XLM, USDC] = knownAssets(cfg);
  const link = (h) => `${cfg.explorer}/tx/${h}`;
  const report = { network, factory, courier: courier.publicKey(), at: new Date().toISOString(), tx: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${link(hash)}`);
  };

  console.log('Deploying a vault through the factory...');
  const d = await deployVault(server, cfg, courier, factory, owner.publicKey);
  report.vault = d.vault;
  log('deploy_vault', d.hash);
  console.log(`  vault ${d.vault}`);

  const depositXlm = process.env.SMOKE_DEPOSIT_XLM || '3';
  console.log(`Courier deposits ${depositXlm} XLM into the vault...`);
  log('deposit', (await depositToVault(server, cfg, courier, d.vault, 'XLM', parseUnits(depositXlm))).hash);

  console.log('ML-DSA-87 signed transfer of 1 XLM out of the vault...');
  const prep = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault: d.vault, sac: XLM.sac, to: courier.publicKey(), units: parseUnits('1') });
  const entries = prep.authXdr.map((b) => xdr.SorobanAuthorizationEntry.fromXdr(b, 'base64'));
  const latest = await server.getLatestLedger();
  const signed = await signVaultEntries(entries, d.vault, owner.secretKey, latest.sequence + SIGNATURE_TTL_LEDGERS, cfg.passphrase);
  const hostFn = xdr.HostFunction.fromXdr(prep.hostFnXdr, 'base64');
  async function submitSigned() {
    const account = await server.getAccount(courier.publicKey());
    const tx = newTx(account, cfg).addOperation(Operation.invokeHostFunction({ func: hostFn, auth: signed })).build();
    const prepared = await server.prepareTransaction(tx);
    prepared.sign(courier);
    return (await sendAndWait(server, prepared)).hash;
  }
  log('ml_dsa_transfer', await submitSigned());

  console.log('Replaying the signed authorization (must fail)...');
  try {
    await submitSigned();
    throw new Error('REPLAY WAS ACCEPTED');
  } catch (e) {
    if (String(e.message).includes('REPLAY WAS ACCEPTED')) throw e;
    report.replay_rejected = true;
    console.log(`  refused as expected (${String(e.message ?? e).slice(0, 70)})`);
  }

  console.log('Swapping 0.5 XLM to USDC on Soroswap (0.5% slippage)...');
  const deadline = () => Math.floor(Date.now() / 1000) + 300;
  const q = await quoteSwap(server, cfg, { fromSac: XLM.sac, toSac: USDC.sac, units: parseUnits('0.5'), venues: ['soroswap'] });
  const s1 = await prepareVaultSwap(server, cfg, { courierPub: courier.publicKey(), vault: d.vault, fromSac: XLM.sac, toSac: USDC.sac, units: parseUnits('0.5'), minOut: (q.out * 9950n) / 10000n, deadlineSec: deadline() });
  log('swap_xlm_usdc', (await sendPreparedVaultTx(server, cfg, { courier, vault: d.vault, mlDsaSecret: owner.secretKey, ...s1 })).hash);
  const usdc = await tokenBalance(server, cfg, USDC.sac, d.vault);
  console.log(`  vault got ${formatUnits(usdc, 7)} USDC (quote ${formatUnits(q.out, 7)})`);

  console.log('Swapping the USDC back to XLM...');
  const q2 = await quoteSwap(server, cfg, { fromSac: USDC.sac, toSac: XLM.sac, units: usdc, venues: ['soroswap'] });
  const s2 = await prepareVaultSwap(server, cfg, { courierPub: courier.publicKey(), vault: d.vault, fromSac: USDC.sac, toSac: XLM.sac, units: usdc, minOut: (q2.out * 9950n) / 10000n, deadlineSec: deadline() });
  log('swap_usdc_xlm', (await sendPreparedVaultTx(server, cfg, { courier, vault: d.vault, mlDsaSecret: owner.secretKey, ...s2 })).hash);

  console.log('Emptying the vault back to the courier...');
  const rest = await tokenBalance(server, cfg, XLM.sac, d.vault);
  const back = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault: d.vault, sac: XLM.sac, to: courier.publicKey(), units: rest });
  log('empty_vault', (await sendPreparedVaultTx(server, cfg, { courier, vault: d.vault, mlDsaSecret: owner.secretKey, ...back })).hash);
  console.log(`  returned ${formatUnits(rest, 7)} XLM`);

  writeFileSync(`deployments/${network}-smoke.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nAll checks passed. Report saved to deployments/${network}-smoke.json`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
