// Empties a vault left behind by a failed mainnet smoke test, back to the smoke courier:
//   node scripts/smoke-recover.mjs .smoke-seeds/<file>.hex C...
// Swaps every other token balance to XLM on the best venue first, then sends the XLM.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { connect } from '../core/network.mjs';
import { deriveVaultKeys } from '../core/steq-core.mjs';
import { hexToBytes } from '@noble/hashes/utils.js';
import { knownAssets, tokenBalance, prepareVaultTransfer, prepareVaultSwap, quoteSwap, sendPreparedVaultTx, formatUnits } from '../core/wallet.mjs';

const [file, vault] = process.argv.slice(2);
if (!file || !vault) {
  console.error('usage: node scripts/smoke-recover.mjs <seed file> <vault C...>');
  process.exit(1);
}
const courier = Keypair.fromSecret(process.env.SMOKE_COURIER_SECRET_MAINNET);
const owner = deriveVaultKeys(hexToBytes(readFileSync(file, 'utf8').trim()), 0);
const { server, cfg } = await connect('mainnet');
const assets = knownAssets(cfg).sort((a, b) => (a.code === 'XLM') - (b.code === 'XLM'));
const XLM = assets.find((a) => a.code === 'XLM');
for (const a of assets) {
  const units = await tokenBalance(server, cfg, a.sac, vault).catch(() => 0n);
  if (units <= 0n) continue;
  let p;
  if (a.code === 'XLM') {
    p = await prepareVaultTransfer(server, cfg, { courierPub: courier.publicKey(), vault, sac: a.sac, to: courier.publicKey(), units });
  } else {
    const q = await quoteSwap(server, cfg, { fromSac: a.sac, toSac: XLM.sac, units, venues: ['soroswap', 'aquarius', 'sushi'] });
    p = await prepareVaultSwap(server, cfg, {
      courierPub: courier.publicKey(), vault, fromSac: a.sac, toSac: XLM.sac, units,
      minOut: (q.out * 9900n) / 10000n, deadlineSec: Math.floor(Date.now() / 1000) + 300,
      path: q.path, venue: q.venue, chain: q.chain, fees: q.fees, curve: q.curve,
    });
  }
  const r = await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: owner.secretKey, ...p });
  console.log(`  ${formatUnits(units)} ${a.code} ${a.code === 'XLM' ? 'back to the courier' : 'swapped to XLM'}: ${cfg.explorer}/tx/${r.hash}`);
}
