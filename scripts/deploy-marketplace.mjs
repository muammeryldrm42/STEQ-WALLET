// Deploys the STEQ NFT marketplace (contracts/marketplace): fixed-price listings
// held in escrow, no fees, no admin, no constructor arguments.
//
//   npm run deploy:marketplace -- testnet
//   npm run deploy:marketplace -- mainnet    (needs SMOKE_COURIER_SECRET_MAINNET or DEPLOYER_SECRET_MAINNET in .env)
//
// On testnet a fresh friendbot-funded key deploys: the contract has no admin, so
// nothing needs to be kept. Result goes to deployments/<network>-marketplace.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Address, Keypair, Operation, scValToNative } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot } from '../core/network.mjs';

const network = process.argv[2] ?? 'testnet';
if (!['testnet', 'mainnet'].includes(network)) {
  console.error('usage: node scripts/deploy-marketplace.mjs <testnet|mainnet>');
  process.exit(1);
}

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const wasm = readFileSync('wasm/steq_marketplace.wasm');
  const wasmHash = createHash('sha256').update(wasm).digest();
  let deployer;
  if (network === 'testnet') {
    deployer = Keypair.random();
    await friendbot(cfg, deployer.publicKey());
  } else {
    const secret = process.env.SMOKE_COURIER_SECRET_MAINNET || process.env.DEPLOYER_SECRET_MAINNET;
    if (!secret) throw new Error('set SMOKE_COURIER_SECRET_MAINNET or DEPLOYER_SECRET_MAINNET in .env');
    deployer = Keypair.fromSecret(secret);
  }
  const record = { network, at: new Date().toISOString(), wasm_hash: wasmHash.toString('hex'), tx: {} };
  const run = async (label, op) => {
    const tx = newTx(await server.getAccount(deployer.publicKey()), cfg).addOperation(op).build();
    const ready = await server.prepareTransaction(tx);
    ready.sign(deployer);
    const { hash, result } = await sendAndWait(server, ready);
    record.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
    return result;
  };
  try {
    await server.getContractWasmByHash(wasmHash);
  } catch {
    await run('upload', Operation.uploadContractWasm({ wasm }));
  }
  const result = await run(
    'create',
    Operation.createCustomContract({ address: Address.fromString(deployer.publicKey()), wasmHash, salt: randomBytes(32), constructorArgs: [] }),
  );
  record.contract = scValToNative(result.returnValue);
  writeFileSync(`deployments/${network}-marketplace.json`, JSON.stringify(record, null, 2) + '\n');
  console.log(`STEQ marketplace on ${network}: ${record.contract}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
