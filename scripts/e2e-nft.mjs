// NFT flow on testnet with fresh keys and no secrets:
//
//   npm run e2e:nft
//
//   1. deploy a vault
//   2. mint 3 tokens of the free STEQ Genesis collection (contracts/demo-nft) into it; each mint is
//      authorized by the vault's ML-DSA-87 signature
//   3. read the collection the way the wallet does (enumerable get_owner_token_id + token_uri,
//      whose metadata and SVG artwork come from the contract itself)
//      and find it again from contract events alone
//   4. send one token out of the vault, signed with ML-DSA-87, and check both owners
//
// Results go to deployments/testnet-nft.json.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Address, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { connect, friendbot } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import { DEMO_NFT, deployVault, discoverNfts, nftCall, nftCollection, prepareDappCall, sendPreparedVaultTx } from '../core/wallet.mjs';

async function main() {
  const { server, cfg } = await connect('testnet', process.env.STELLAR_RPC_URL);
  const { factory } = JSON.parse(readFileSync('deployments/testnet.json', 'utf8'));
  const C = DEMO_NFT.testnet;
  const courier = Keypair.random();
  await friendbot(cfg, courier.publicKey());
  const owner = deriveVaultKeys(randomBytes(64), 0);
  const report = { network: 'testnet', collection: C, at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };
  const vaultCall = async (label, func) => {
    const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func });
    log(label, (await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: owner.secretKey, ...prep })).hash);
  };

  console.log('Deploying a vault...');
  const d = await deployVault(server, cfg, courier, factory, owner.publicKey);
  const vault = d.vault;
  report.vault = vault;
  log('deploy_vault', d.hash);
  const start = (await server.getLatestLedger()).sequence;

  console.log('Minting 3 demo NFTs into the vault (ML-DSA-87 authorized)...');
  for (let i = 1; i <= 3; i++) await vaultCall(`mint_${i}`, nftCall(C, 'mint', [Address.fromString(vault).toScVal()]));

  const col = await nftCollection(server, cfg, C, vault);
  if (!col || col.tokens.length !== 3 || !col.tokens.every((t) => t.uri?.startsWith('data:application/json;base64,'))) throw new Error(`unexpected collection read: ${JSON.stringify(col)?.slice(0, 300)}`);
  // the metadata and the image are both inside the URI: decode and check them
  for (const t of col.tokens) {
    const meta = JSON.parse(Buffer.from(t.uri.slice('data:application/json;base64,'.length), 'base64').toString('utf8'));
    const svg = Buffer.from(meta.image.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
    if (meta.name !== `${col.name} #${t.id}` || !svg.startsWith('<svg') || !svg.endsWith('</svg>')) throw new Error(`bad on-chain metadata for #${t.id}`);
    if (t === col.tokens[0]) writeFileSync('deployments/testnet-nft-sample.svg', svg);
  }
  report.checks.read = `${col.name} (${col.symbol}): ${col.tokens.map((t) => `#${t.id}`).join(', ')}, metadata and SVG artwork decoded from the on-chain token_uri`;
  console.log(`  ${report.checks.read}`);

  const end = (await server.getLatestLedger()).sequence;
  const { found } = await discoverNfts(server, cfg, vault, { startLedger: start, endLedger: end });
  if ((found[C] ?? []).length !== 3) throw new Error(`event discovery found ${JSON.stringify(found)}`);
  report.checks.discovery = 'the collection and all 3 ids were found from mint events alone';

  console.log('Sending one NFT out of the vault...');
  const bob = Keypair.random().publicKey();
  const id = col.tokens[0].id;
  await vaultCall('nft_transfer', nftCall(C, 'transfer', [Address.fromString(vault).toScVal(), Address.fromString(bob).toScVal(), nativeToScVal(id, { type: 'u32' })]));
  const after = await nftCollection(server, cfg, C, vault);
  const theirs = await nftCollection(server, cfg, C, bob);
  if (after.tokens.some((t) => t.id === id) || !theirs.tokens.some((t) => t.id === id)) throw new Error('ownership did not move');
  report.checks.transfer = `token #${id} moved from the vault to ${bob}`;

  writeFileSync('deployments/testnet-nft.json', JSON.stringify(report, null, 2) + '\n');
  console.log('\nAll NFT checks passed. Report saved to deployments/testnet-nft.json');
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
