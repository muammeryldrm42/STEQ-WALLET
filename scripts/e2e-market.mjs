// The NFT marketplace end to end, with two vaults (a seller and a buyer):
//
//   npm run e2e:market        testnet, fresh keys, no secrets
//   npm run smoke:market      mainnet, small amounts, needs SMOKE_COURIER_SECRET_MAINNET in .env
//
//   1. deploy a seller vault and a buyer vault (each signs with its own ML-DSA-87 key)
//   2. the seller free-mints a STEQ Genesis NFT and lists it; the NFT moves into the
//      marketplace contract (escrow) in the same ML-DSA-87 signed call
//   3. the seller lowers the price; a purchase at the old price is refused
//   4. the buyer buys at the listed price: the seller gets the full price (no fee) and
//      the buyer's vault gets the NFT, in one transaction signed by the buyer's vault
//   5. the buyer relists it and cancels: the NFT comes back
//   6. on mainnet, both vaults are emptied back to the courier
//
// Results go to deployments/<network>-market.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Address, Keypair, xdr } from '@stellar/stellar-sdk';
import { connect, friendbot } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import { freshSmokeSeed } from './smoke-seed.mjs';
import {
  DEMO_NFT,
  MARKETPLACE,
  deployVault,
  depositToVault,
  formatUnits,
  knownAssets,
  marketCalls,
  marketListings,
  marketListingsPage,
  marketListing,
  marketStats,
  nftCall,
  parseUnits,
  prepareDappCall,
  prepareVaultTransfer,
  readCall,
  sendPreparedVaultTx,
  tokenBalance,
} from '../core/wallet.mjs';

const network = process.argv[2] === 'mainnet' ? 'mainnet' : 'testnet';

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const market = JSON.parse(readFileSync(`deployments/${network}-marketplace.json`, 'utf8')).contract;
  if (market !== MARKETPLACE[network]) throw new Error(`core MARKETPLACE.${network} does not match deployments/${network}-marketplace.json`);
  const { factory } = JSON.parse(readFileSync(`deployments/${network}.json`, 'utf8'));
  const nft = DEMO_NFT[network];
  const XLM = knownAssets(cfg).find((a) => a.code === 'XLM');
  let courier;
  if (network === 'testnet') {
    courier = Keypair.random();
    await friendbot(cfg, courier.publicKey());
  } else {
    const secret = process.env.SMOKE_COURIER_SECRET_MAINNET;
    if (!secret) throw new Error('no SMOKE_COURIER_SECRET_MAINNET in .env');
    courier = Keypair.fromSecret(secret);
  }
  const seed = () => (network === 'mainnet' ? freshSmokeSeed('market') : randomBytes(64));
  const seller = deriveVaultKeys(seed(), 0);
  const buyer = deriveVaultKeys(seed(), 0);
  const report = { network, market, collection: nft, courier: courier.publicKey(), at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };
  const vaultCall = async (label, who, func) => {
    const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault: who.vault, func });
    log(label, (await sendPreparedVaultTx(server, cfg, { courier, vault: who.vault, mlDsaSecret: who.keys.secretKey, ...prep })).hash);
  };
  const owner = async (id) => String(await readCall(server, cfg, nft, 'owner_of', [xdr.ScVal.scvU32(id)]));

  console.log('Deploying a seller vault and a buyer vault...');
  const s = { keys: seller };
  const b = { keys: buyer };
  for (const [label, v] of [['seller', s], ['buyer', b]]) {
    const d = await deployVault(server, cfg, courier, factory, v.keys.publicKey);
    v.vault = d.vault;
    report[`${label}_vault`] = d.vault;
    log(`deploy_${label}_vault`, d.hash);
  }
  const price1 = parseUnits(network === 'mainnet' ? '0.6' : '5');
  const price2 = parseUnits(network === 'mainnet' ? '0.5' : '4');
  console.log('Funding the buyer vault...');
  log('deposit_buyer', (await depositToVault(server, cfg, courier, b.vault, 'XLM', price1 + parseUnits('0.2'))).hash);

  console.log('Seller mints a free STEQ Genesis NFT...');
  await vaultCall('mint', s, nftCall(nft, 'mint', [Address.fromString(s.vault).toScVal()]));
  const tokenId = Number(await readCall(server, cfg, nft, 'total_supply')) - 1;
  if ((await owner(tokenId)) !== s.vault) throw new Error('mint did not land in the seller vault');

  console.log(`Seller lists #${tokenId} for ${formatUnits(price1)} XLM (NFT moves into escrow)...`);
  await vaultCall('list', s, marketCalls.list(market, { vault: s.vault, nft, tokenId, payToken: XLM.sac, price: price1 }));
  const listing = (await marketListingsPage(server, cfg, market, { nft })).items.find((l) => l.tokenId === tokenId);
  if (!listing || listing.seller !== s.vault || listing.price !== price1) throw new Error('listing not found in contract storage');
  if ((await owner(tokenId)) !== market) throw new Error('the NFT is not in escrow');
  report.listing_id = listing.id;
  report.checks.list = `listing #${listing.id} read back from the contract; NFT #${tokenId} held by the marketplace`;

  console.log(`Seller lowers the price to ${formatUnits(price2)} XLM...`);
  await vaultCall('set_price', s, marketCalls.setPrice(market, { id: listing.id, price: price2 }));
  try {
    await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault: b.vault, func: marketCalls.buy(market, { vault: b.vault, id: listing.id, payToken: XLM.sac, price: price1 }) });
    throw new Error('a purchase at the old price was not refused');
  } catch (e) {
    if (!/Error\(Contract, #4\)/.test(String(e.message))) throw e;
    report.checks.old_price_refused = 'buying at the old price fails with PriceChanged (contract error #4)';
  }

  const sellerBefore = await tokenBalance(server, cfg, XLM.sac, s.vault);
  console.log('Buyer buys it at the listed price...');
  await vaultCall('buy', b, marketCalls.buy(market, { vault: b.vault, id: listing.id, payToken: XLM.sac, price: price2 }));
  const sellerAfter = await tokenBalance(server, cfg, XLM.sac, s.vault);
  if (sellerAfter - sellerBefore !== price2) throw new Error(`seller got ${formatUnits(sellerAfter - sellerBefore)} instead of ${formatUnits(price2)}`);
  if ((await owner(tokenId)) !== b.vault) throw new Error('the NFT did not reach the buyer vault');
  const stats = await marketStats(server, cfg, market, nft);
  report.checks.buy = `seller vault received exactly ${formatUnits(price2)} XLM (no fee); NFT #${tokenId} now in the buyer vault; collection sales ${stats.sales}`;
  console.log(`  ${report.checks.buy}`);

  console.log('Buyer relists it and cancels...');
  await vaultCall('relist', b, marketCalls.list(market, { vault: b.vault, nft, tokenId, payToken: XLM.sac, price: price1 }));
  const relisted = (await marketListingsPage(server, cfg, market, { nft })).items.find((l) => l.tokenId === tokenId);
  await vaultCall('cancel', b, marketCalls.cancel(market, { id: relisted.id }));
  if ((await owner(tokenId)) !== b.vault) throw new Error('cancel did not return the NFT');
  if ((await marketListing(server, cfg, market, relisted.id)) !== null) throw new Error('cancelled listing still active');
  if ((await marketListings(server, cfg, market)).some((l) => l.id === relisted.id)) throw new Error('cancelled listing still in the index');
  report.checks.cancel = `listing #${relisted.id} cancelled; NFT back in the buyer vault`;

  if (network === 'mainnet') {
    console.log('Emptying both vaults back to the courier...');
    for (const [label, v] of [['seller', s], ['buyer', b]]) {
      const units = await tokenBalance(server, cfg, XLM.sac, v.vault);
      if (units <= 0n) continue;
      const p = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault: v.vault, sac: XLM.sac, to: courier.publicKey(), units });
      log(`empty_${label}`, (await sendPreparedVaultTx(server, cfg, { courier, vault: v.vault, mlDsaSecret: v.keys.secretKey, ...p })).hash);
    }
  }

  writeFileSync(`deployments/${network}-market.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nAll marketplace checks passed. Report saved to deployments/${network}-market.json`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
