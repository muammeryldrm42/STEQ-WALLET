// Deploys the STEQ vault code and the factory to testnet or mainnet.
//
//   npm run deploy:testnet
//   npm run deploy:mainnet
//
// Steps: upload vault wasm -> upload factory wasm -> create the factory with the
// vault wasm hash as its constructor argument. Results go to deployments/<network>.json.
//
// The deployer key is read from DEPLOYER_SECRET in .env. If it is missing, a new
// key is generated and written to .env (testnet: funded with friendbot; mainnet:
// the script prints the address and waits until you send it a few XLM).
import 'dotenv/config';
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, existsSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Keypair, Operation, Address, xdr, scValToNative } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot, waitForAccount } from '../core/network.mjs';

const network = process.argv[2];
if (!['testnet', 'mainnet'].includes(network)) {
  console.error('usage: node scripts/deploy.mjs <testnet|mainnet>');
  process.exit(1);
}

const WASM_DIR = 'wasm';
const vaultWasm = readFileSync(`${WASM_DIR}/steq_vault.wasm`);
const factoryWasm = readFileSync(`${WASM_DIR}/steq_factory.wasm`);
const sha = (b) => createHash('sha256').update(b).digest();

function loadOrCreateDeployer() {
  // On mainnet the funded test account pays when set (the first deployer was merged after use).
  if (network === 'mainnet' && process.env.SMOKE_COURIER_SECRET_MAINNET) return Keypair.fromSecret(process.env.SMOKE_COURIER_SECRET_MAINNET);
  const envKey = network === 'mainnet' ? 'DEPLOYER_SECRET_MAINNET' : 'DEPLOYER_SECRET_TESTNET';
  if (process.env[envKey]) return Keypair.fromSecret(process.env[envKey]);
  const kp = Keypair.random();
  const line = `\n# Created by scripts/deploy.mjs for ${network}. Keep this file private.\n${envKey}=${kp.secret()}\n`;
  appendFileSync('.env', line);
  console.log(`Created a new ${network} deployer key and saved it to .env (${envKey}).`);
  if (network === 'mainnet') console.log('Back up .env: this key will hold the XLM you send for deployment fees.');
  return kp;
}

async function main() {
  const { server, url, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  console.log(`Network: ${network} via ${url}`);

  const deployer = loadOrCreateDeployer();
  console.log(`Deployer: ${deployer.publicKey()}`);
  if (network === 'testnet') await friendbot(cfg, deployer.publicKey());
  await waitForAccount(
    server,
    deployer.publicKey(),
    `Waiting for ${deployer.publicKey()} to be funded. Send it at least 20 XLM on ${network}.`,
  );

  const record = { network, rpc: url, deployer: deployer.publicKey(), at: new Date().toISOString(), tx: {} };

  async function run(label, op) {
    const account = await server.getAccount(deployer.publicKey());
    const tx = newTx(account, cfg).addOperation(op).build();
    const prepared = await server.prepareTransaction(tx);
    prepared.sign(deployer);
    const { hash, result } = await sendAndWait(server, prepared);
    record.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
    return result;
  }

  async function upload(label, wasm) {
    const wasmHash = sha(wasm);
    try {
      await server.getContractWasmByHash(wasmHash);
      console.log(`  ${label}: already on chain`);
    } catch {
      await run(label, Operation.uploadContractWasm({ wasm }));
    }
    return wasmHash;
  }

  console.log('Uploading contract code...');
  const vaultHash = await upload('upload_vault', vaultWasm);
  const factoryHash = await upload('upload_factory', factoryWasm);
  record.vault_wasm_hash = vaultHash.toString('hex');
  record.factory_wasm_hash = factoryHash.toString('hex');

  console.log('Creating the factory...');
  const result = await run(
    'create_factory',
    Operation.createCustomContract({
      address: Address.fromString(deployer.publicKey()),
      wasmHash: factoryHash,
      salt: randomBytes(32),
      constructorArgs: [xdr.ScVal.scvBytes(vaultHash)],
    }),
  );
  record.factory = scValToNative(result.returnValue);

  mkdirSync('deployments', { recursive: true });
  const file = `deployments/${network}.json`;
  if (existsSync(file)) {
    const previous = JSON.parse(readFileSync(file, 'utf8'));
    record.previous = previous.factory;
  }
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n');

  console.log('');
  console.log(`Vault wasm hash:   ${record.vault_wasm_hash}`);
  console.log(`Factory wasm hash: ${record.factory_wasm_hash}`);
  console.log(`Factory contract:  ${record.factory}`);
  console.log(`Saved to ${file}`);
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
