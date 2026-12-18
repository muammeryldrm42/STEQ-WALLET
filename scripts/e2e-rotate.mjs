// Vault key rotation end to end:
//
//   npm run e2e:rotate        testnet, fresh keys, no secrets
//   npm run smoke:rotate      mainnet, small amounts, needs SMOKE_COURIER_SECRET_MAINNET in .env
//
//   1. deploy a vault controlled by ML-DSA-87 key A and put some XLM in it
//   2. key A signs rotate_key: the vault now obeys key B (a different seed)
//   3. the vault reports key B from public_key(); its address and balance are unchanged
//   4. a transfer signed with the old key A is refused
//   5. a transfer signed with key B goes through
//   6. the vault registers itself in the vault directory (signed with key B), and a
//      lookup by key B finds it: new words alone lead back to the vault
//   7. on mainnet, the vault is emptied back to the courier (signed with key B)
//
// Results go to deployments/<network>-rotate.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { bytesToHex } from '@noble/hashes/utils.js';
import { connect, friendbot } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import { freshSmokeSeed } from './smoke-seed.mjs';
import {
  DIRECTORY,
  directoryRegisterCall,
  findVaultsByKey,
  prepareDappCall,
  deployVault,
  depositToVault,
  formatUnits,
  knownAssets,
  parseUnits,
  prepareVaultRotate,
  prepareVaultTransfer,
  sendPreparedVaultTx,
  tokenBalance,
  vaultPublicKey,
} from '../core/wallet.mjs';

const network = process.argv[2] === 'mainnet' ? 'mainnet' : 'testnet';

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const { factory } = JSON.parse(readFileSync(`deployments/${network}.json`, 'utf8'));
  const XLM = knownAssets(cfg).find((a) => a.code === 'XLM');
  let courier;
  if (network === 'testnet') {
    courier = Keypair.random();
    await friendbot(cfg, courier.publicKey());
  } else {
    courier = Keypair.fromSecret(process.env.SMOKE_COURIER_SECRET_MAINNET);
  }
  const seed = (label) => (network === 'mainnet' ? freshSmokeSeed(label) : randomBytes(64));
  const keyA = deriveVaultKeys(seed('rotate-a'), 0);
  const keyB = deriveVaultKeys(seed('rotate-b'), 0);
  const report = { network, factory, courier: courier.publicKey(), at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };
  const fp = (pk) => bytesToHex(pk.slice(0, 8));

  console.log('Deploying a vault controlled by key A...');
  const d = await deployVault(server, cfg, courier, factory, keyA.publicKey);
  const vault = d.vault;
  report.vault = vault;
  log('deploy_vault', d.hash);
  const amount = parseUnits(network === 'mainnet' ? '0.5' : '20');
  log('deposit', (await depositToVault(server, cfg, courier, vault, 'XLM', amount)).hash);
  report.checks.key_before = `public_key() starts ${fp(await vaultPublicKey(server, cfg, vault))}…, key A is ${fp(keyA.publicKey)}…`;

  console.log('Key A signs rotate_key: the vault moves to key B...');
  const rot = await prepareVaultRotate(server, cfg, { courierPub: courier.publicKey(), vault, newPublicKey: keyB.publicKey });
  log('rotate_key', (await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: keyA.secretKey, ...rot })).hash);
  const now = await vaultPublicKey(server, cfg, vault);
  if (bytesToHex(now) !== bytesToHex(keyB.publicKey)) throw new Error('the vault does not report key B');
  const bal = await tokenBalance(server, cfg, XLM.sac, vault);
  if (bal !== amount) throw new Error(`balance changed: ${formatUnits(bal)}`);
  report.checks.key_after = `public_key() is now key B (${fp(now)}…); same vault address, balance still ${formatUnits(bal)} XLM`;
  console.log(`  ${report.checks.key_after}`);

  const one = parseUnits('0.1');
  console.log('A transfer signed with the old key A must be refused...');
  try {
    const p = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault, sac: XLM.sac, to: courier.publicKey(), units: one });
    await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: keyA.secretKey, ...p });
    throw new Error('the old key could still spend');
  } catch (e) {
    if (String(e.message).includes('the old key could still spend')) throw e;
    report.checks.old_key_refused = `refused: ${String(e.message).slice(0, 80)}`;
    console.log(`  ${report.checks.old_key_refused}`);
  }

  console.log('A transfer signed with key B goes through...');
  const p = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault, sac: XLM.sac, to: courier.publicKey(), units: one });
  log('transfer_new_key', (await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: keyB.secretKey, ...p })).hash);

  if (DIRECTORY[network]) {
    console.log('The vault registers itself in the directory (key B signs)...');
    const reg = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func: directoryRegisterCall(cfg, vault) });
    log('directory_register', (await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: keyB.secretKey, ...reg })).hash);
    const found = await findVaultsByKey(server, cfg, keyB.publicKey);
    if (!found.vaults.includes(vault)) throw new Error(`directory lookup by key B did not return the vault: ${JSON.stringify(found.vaults)}`);
    const none = await findVaultsByKey(server, cfg, keyA.publicKey);
    if (none.vaults.length) throw new Error('directory lists the vault for the old key');
    report.directory = DIRECTORY[network];
    report.checks.directory = `lookup by key B returns ${vault}; lookup by the old key A returns nothing`;
    console.log(`  ${report.checks.directory}`);
  }

  if (network === 'mainnet') {
    console.log('Emptying the vault back to the courier (key B)...');
    const rest = await tokenBalance(server, cfg, XLM.sac, vault);
    const q = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault, sac: XLM.sac, to: courier.publicKey(), units: rest });
    log('empty_vault', (await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: keyB.secretKey, ...q })).hash);
  }

  writeFileSync(`deployments/${network}-rotate.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nAll rotation checks passed. Report saved to deployments/${network}-rotate.json`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
