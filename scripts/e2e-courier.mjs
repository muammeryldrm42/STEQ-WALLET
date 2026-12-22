// Finding the courier again after a reinstall, end to end on testnet:
//
//   npm run e2e:courier       fresh words, no secrets
//
// Which courier is in use is not stored anywhere but in the browser. This checks that the words and
// the ledger are enough to find it again, with the same functions the wallet uses.
//
//   1. new words: friendbot funds courier 0, which creates the vault
//   2. the courier is rotated three times
//   3. starting from the words alone, the ledger leads to courier 3
//   4. somebody pays courier 0, an address from before the rotations: courier 3 is still the one in
//      use, and the payment is seen on courier 0
//   5. that payment is moved to courier 3, and the way from the words is still found
//   6. other words with three accounts in use, as from another wallet: the first one stays the courier
//
// Results go to deployments/testnet-courier.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { connect, friendbot } from '../core/network.mjs';
import { courierKeypair, generateMnemonic, seedFromMnemonic, vaultKeys } from '../core/keys.mjs';
import { COURIER_WINDOW, latestCourier, readCouriers, spareXlm } from '../core/couriers.mjs';
import { deployVault, formatUnits, moveCourierXlm, parseUnits, payCourier } from '../core/wallet.mjs';

async function main() {
  const { server, cfg } = await connect('testnet', process.env.STELLAR_RPC_URL);
  const { factory } = JSON.parse(readFileSync('deployments/testnet.json', 'utf8'));
  const report = { network: 'testnet', factory, at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };
  const check = (label, ok, text) => {
    if (!ok) throw new Error(`${label}: ${text}`);
    report.checks[label] = text;
    console.log(`  ${text}`);
  };
  /** What an empty browser does with nothing but the words. */
  const look = async (seed) => {
    const couriers = await readCouriers(server, Array.from({ length: COURIER_WINDOW }, (_, i) => courierKeypair(seed, i).publicKey()));
    return { couriers, latest: latestCourier(couriers, 0) };
  };
  const somebody = Keypair.random();
  await friendbot(cfg, somebody.publicKey());

  const seed = seedFromMnemonic(generateMnemonic());
  const courier = (i) => courierKeypair(seed, i);
  console.log('New words, a vault, three rotations...');
  await friendbot(cfg, courier(0).publicKey());
  log('deploy_vault', (await deployVault(server, cfg, courier(0), factory, vaultKeys(seed, 0).publicKey)).hash);
  for (let i = 0; i < 3; i++) log(`rotate_${i}_to_${i + 1}`, (await moveCourierXlm(server, cfg, courier(i), courier(i + 1).publicKey())).hash);
  report.couriers = [0, 1, 2, 3].map((i) => courier(i).publicKey());

  console.log('From the words alone...');
  const first = await look(seed);
  check('found_after_rotations', first.latest === 3, `the ledger leads from courier 0 to courier ${first.latest}`);

  console.log('Somebody pays courier 0, the address from before the rotations...');
  log('late_payment', (await payCourier(server, cfg, somebody, courier(0).publicKey(), parseUnits('25'))).hash);
  const second = await look(seed);
  const seen = spareXlm(second.couriers.find((c) => c.index === 0));
  check('late_payment_seen', second.latest === 3 && seen > parseUnits('24'), `courier ${second.latest} is still in use, and ${formatUnits(seen)} XLM is seen on courier 0`);

  console.log('It is moved to the courier in use...');
  log('collect', (await moveCourierXlm(server, cfg, courier(0), courier(3).publicKey())).hash);
  const third = await look(seed);
  check('found_after_collecting', third.latest === 3 && spareXlm(third.couriers.find((c) => c.index === 0)) === 0n, `courier 0 is empty again and the ledger still leads to courier ${third.latest}`);

  console.log('Other words, three accounts in use, as from another wallet...');
  const other = seedFromMnemonic(generateMnemonic());
  const account = (i) => courierKeypair(other, i);
  await friendbot(cfg, account(0).publicKey());
  for (const i of [1, 2]) await payCourier(server, cfg, account(0), account(i).publicKey(), parseUnits('100'));
  await payCourier(server, cfg, account(0), somebody.publicKey(), parseUnits('1')); // the first account is used after that
  const fourth = await look(other);
  check('first_account_stays', fourth.couriers.length === 3 && fourth.latest === 0, `three accounts exist and account ${fourth.latest} stays the courier`);

  writeFileSync('deployments/testnet-courier.json', JSON.stringify(report, null, 2) + '\n');
  console.log('\nAll courier checks passed. Report saved to deployments/testnet-courier.json');
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
