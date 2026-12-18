// Deploys the STEQ vault directory (contracts/directory): finds a vault from the key
// that controls it after a key change. No admin; the constructor fixes the official
// vault Wasm hash, read from wasm/steq_vault.wasm.
//
//   npm run deploy:directory -- testnet
//   npm run deploy:directory -- mainnet    (needs SMOKE_COURIER_SECRET_MAINNET or DEPLOYER_SECRET_MAINNET in .env)
//
// Result goes to deployments/<network>-directory.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Address, Keypair, Operation, nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot } from '../core/network.mjs';

const network = process.argv[2] ?? 'testnet';
if (!['testnet', 'mainnet'].includes(network)) {
  console.error('usage: node scripts/deploy-directory.mjs <testnet|mainnet>');
  process.exit(1);
}

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const wasm = readFileSync('wasm/steq_directory.wasm');
  const wasmHash = createHash('sha256').update(wasm).digest();
  const vaultWasm = createHash('sha256').update(readFileSync('wasm/steq_vault.wasm')).digest();
  let deployer;
  if (network === 'testnet') {
    deployer = Keypair.random();
    await friendbot(cfg, deployer.publicKey());
  } else {
    const secret = process.env.SMOKE_COURIER_SECRET_MAINNET || process.env.DEPLOYER_SECRET_MAINNET;
    if (!secret) throw new Error('set SMOKE_COURIER_SECRET_MAINNET or DEPLOYER_SECRET_MAINNET in .env');
    deployer = Keypair.fromSecret(secret);
  }
  const record = { network, at: new Date().toISOString(), wasm_hash: wasmHash.toString('hex'), vault_wasm: vaultWasm.toString('hex'), tx: {} };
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
    Operation.createCustomContract({ address: Address.fromString(deployer.publicKey()), wasmHash, salt: randomBytes(32), constructorArgs: [nativeToScVal(vaultWasm, { type: 'bytes' })] }),
  );
  record.contract = scValToNative(result.returnValue);
  writeFileSync(`deployments/${network}-directory.json`, JSON.stringify(record, null, 2) + '\n');
  console.log(`STEQ vault directory on ${network}: ${record.contract}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
