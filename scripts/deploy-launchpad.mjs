// Deploys the STEQ launchpad (contracts/launchpad) and uploads the launch token
// it deploys for every launch (contracts/launch-token). No admin, no owner.
// The price oracle and the quote assets (LAUNCH_ORACLE, LAUNCH_QUOTES in core/wallet.mjs)
// are fixed in the constructor for good. On testnet run setup-launch-testnet.mjs first.
//
//   npm run deploy:launchpad -- testnet
//   npm run deploy:launchpad -- mainnet    (needs SMOKE_COURIER_SECRET_MAINNET or DEPLOYER_SECRET_MAINNET in .env)
//
// On testnet a fresh friendbot-funded key deploys. Result goes to deployments/<network>-launchpad.json.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Address, Keypair, Operation, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot } from '../core/network.mjs';
import { LAUNCH_ORACLE, LAUNCH_QUOTES } from '../core/wallet.mjs';

const network = process.argv[2] ?? 'testnet';
if (!['testnet', 'mainnet'].includes(network)) {
  console.error('usage: node scripts/deploy-launchpad.mjs <testnet|mainnet>');
  process.exit(1);
}

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const tokenWasm = readFileSync('wasm/steq_launch_token.wasm');
  const lpWasm = readFileSync('wasm/steq_launchpad.wasm');
  const hash = (b) => createHash('sha256').update(b).digest();
  let deployer;
  if (network === 'testnet') {
    deployer = Keypair.random();
    await friendbot(cfg, deployer.publicKey());
  } else {
    const secret = process.env.SMOKE_COURIER_SECRET_MAINNET || process.env.DEPLOYER_SECRET_MAINNET;
    if (!secret) throw new Error('set SMOKE_COURIER_SECRET_MAINNET or DEPLOYER_SECRET_MAINNET in .env');
    deployer = Keypair.fromSecret(secret);
  }
  const oracle = LAUNCH_ORACLE[network];
  const quotes = LAUNCH_QUOTES[network];
  if (!oracle || !quotes?.length) throw new Error(`set LAUNCH_ORACLE.${network} and LAUNCH_QUOTES.${network} in core/wallet.mjs first`);
  // the contract's Map<Address, Symbol>: keys in the order the host sorts them (by ScVal)
  const entries = quotes
    .map((q) => ({ k: Address.fromString(q.sac).toScVal(), v: xdr.ScVal.scvSymbol(q.oracle) }))
    .sort((a, b) => Buffer.compare(a.k.toXDR(), b.k.toXDR()))
    .map(({ k, v }) => new xdr.ScMapEntry({ key: k, val: v }));
  const record = { network, at: new Date().toISOString(), token_wasm_hash: hash(tokenWasm).toString('hex'), launchpad_wasm_hash: hash(lpWasm).toString('hex'), oracle, quotes, tx: {} };
  const run = async (label, op) => {
    const tx = newTx(await server.getAccount(deployer.publicKey()), cfg).addOperation(op).build();
    const ready = await server.prepareTransaction(tx);
    ready.sign(deployer);
    const { hash: h, result } = await sendAndWait(server, ready);
    record.tx[label] = h;
    console.log(`  ${label}: ${cfg.explorer}/tx/${h}`);
    return result;
  };
  for (const [label, wasm] of [['upload_token', tokenWasm], ['upload_launchpad', lpWasm]]) {
    try {
      await server.getContractWasmByHash(hash(wasm));
      console.log(`  ${label}: already on chain`);
    } catch {
      await run(label, Operation.uploadContractWasm({ wasm }));
    }
  }
  const result = await run(
    'create',
    Operation.createCustomContract({
      address: Address.fromString(deployer.publicKey()),
      wasmHash: hash(lpWasm),
      salt: randomBytes(32),
      constructorArgs: [nativeToScVal(hash(tokenWasm), { type: 'bytes' }), Address.fromString(oracle).toScVal(), xdr.ScVal.scvMap(entries)],
    }),
  );
  record.contract = scValToNative(result.returnValue);
  writeFileSync(`deployments/${network}-launchpad.json`, JSON.stringify(record, null, 2) + '\n');
  console.log(`STEQ launchpad on ${network}: ${record.contract}`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
