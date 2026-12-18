// Mainnet check of the free STEQ Genesis mint, signed by a vault.
//
//   npm run smoke:nft
//
// Needs a funded mainnet courier in .env as SMOKE_COURIER_SECRET_MAINNET.
//   1. derive an ML-DSA-87 key from a fresh random seed and deploy its vault
//   2. mint one STEQ Genesis NFT into the vault (the vault authorizes the mint with ML-DSA-87)
//   3. read it back like the wallet does and decode the on-chain artwork
//   4. send it from the vault to the courier, signed with ML-DSA-87, so it is not lost
//      with the throwaway vault key
//
// Results go to deployments/mainnet-nft-smoke.json.
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Address, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { freshSmokeSeed } from './smoke-seed.mjs';
import { connect } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import { DEMO_NFT, deployVault, nftCall, nftCollection, prepareDappCall, sendPreparedVaultTx } from '../core/wallet.mjs';

async function main() {
  const secret = process.env.SMOKE_COURIER_SECRET_MAINNET;
  if (!secret) throw new Error('no SMOKE_COURIER_SECRET_MAINNET in .env');
  const { server, cfg } = await connect('mainnet');
  const { factory } = JSON.parse(readFileSync('deployments/mainnet.json', 'utf8'));
  const C = DEMO_NFT.mainnet;
  const courier = Keypair.fromSecret(secret);
  const owner = deriveVaultKeys(freshSmokeSeed('smoke-nft'), 0);
  const report = { network: 'mainnet', collection: C, at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };
  console.log('Deploying a vault...');
  const d = await deployVault(server, cfg, courier, factory, owner.publicKey);
  const vault = d.vault;
  report.vault = vault;
  log('deploy_vault', d.hash);
  const vaultCall = async (label, func) => {
    const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
    log(label, (await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: owner.secretKey, ...prep })).hash);
  };
  console.log('Free mint of one STEQ Genesis NFT into the vault...');
  await vaultCall('mint', nftCall(C, 'mint', [Address.fromString(vault).toScVal()]));
  const col = await nftCollection(server, cfg, C, vault);
  const t = col?.tokens[0];
  if (!t?.uri?.startsWith('data:application/json;base64,')) throw new Error('mint not found');
  const meta = JSON.parse(Buffer.from(t.uri.split(',')[1], 'base64').toString('utf8'));
  const svg = Buffer.from(meta.image.split(',')[1], 'base64').toString('utf8');
  if (!svg.startsWith('<svg') || !meta.name.startsWith('STEQ Genesis #')) throw new Error('bad metadata');
  writeFileSync('deployments/mainnet-nft-sample.svg', svg);
  report.checks.read = `${meta.name}: metadata and SVG decoded from the on-chain token_uri`;
  console.log(`  ${report.checks.read}`);
  console.log('Sending it from the vault to the courier...');
  await vaultCall('nft_transfer', nftCall(C, 'transfer', [Address.fromString(vault).toScVal(), Address.fromString(courier.publicKey()).toScVal(), nativeToScVal(t.id, { type: 'u32' })]));
  const theirs = await nftCollection(server, cfg, C, courier.publicKey());
  if (!theirs.tokens.some((x) => x.id === t.id)) throw new Error('transfer did not land');
  report.checks.transfer = `token #${t.id} moved from the vault to ${courier.publicKey()}`;
  writeFileSync('deployments/mainnet-nft-smoke.json', JSON.stringify(report, null, 2) + '\n');
  console.log('\nAll checks passed. Report saved to deployments/mainnet-nft-smoke.json');
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
