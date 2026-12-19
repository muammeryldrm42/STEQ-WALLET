// Testnet only: test versions of the launchpad's quote assets and a stand-in price oracle.
//
//   node scripts/setup-launch-testnet.mjs
//
// USDC and USDT0 do not exist on testnet in a form the launchpad can use,
// so a fresh issuer issues test versions (and deploys their asset contracts), and
// contracts/test-oracle stands in for Reflector with today's mainnet Reflector prices.
// The issuer's secret goes to .smoke-seeds/ (gitignored): it mints test assets for test vaults.
// Result: deployments/testnet-launch-quotes.json.
import 'dotenv/config';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Address, Asset, Keypair, Operation, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot } from '../core/network.mjs';
import { readCall } from '../core/wallet.mjs';

const REFLECTOR_MAINNET = 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN';
const CODES = [
  ['USDC', 'USDC'],
  ['USDT0', 'USDT'],
];

async function main() {
  const { server, cfg } = await connect('testnet');
  const main = await connect('mainnet');
  const issuer = Keypair.random();
  await friendbot(cfg, issuer.publicKey());
  mkdirSync('.smoke-seeds', { recursive: true });
  writeFileSync(`.smoke-seeds/testnet-launch-issuer-${Date.now()}.txt`, issuer.secret() + '\n');
  const run = async (op) => {
    const tx = newTx(await server.getAccount(issuer.publicKey()), cfg).addOperation(op).build();
    const ready = await server.prepareTransaction(tx);
    ready.sign(issuer);
    return sendAndWait(server, ready);
  };
  const record = { network: 'testnet', at: new Date().toISOString(), issuer: issuer.publicKey(), quotes: [] };
  record.quotes.push({ code: 'XLM', oracle: 'XLM', sac: Asset.native().contractId(cfg.passphrase) });
  for (const [code, oracle] of CODES) {
    const asset = new Asset(code, issuer.publicKey());
    await run(Operation.createStellarAssetContract({ asset }));
    record.quotes.push({ code, oracle, sac: asset.contractId(cfg.passphrase) });
    console.log(`  ${code}: ${asset.contractId(cfg.passphrase)}`);
  }
  // stand-in oracle, live prices copied from mainnet Reflector
  const wasm = readFileSync('wasm/steq_test_oracle.wasm');
  const hash = createHash('sha256').update(wasm).digest();
  try {
    await server.getContractWasmByHash(hash);
  } catch {
    await run(Operation.uploadContractWasm({ wasm }));
  }
  const created = await run(
    Operation.createCustomContract({ address: Address.fromString(issuer.publicKey()), wasmHash: hash, salt: randomBytes(32), constructorArgs: [Address.fromString(issuer.publicKey()).toScVal(), xdr.ScVal.scvBool(true)] }),
  );
  record.oracle = scValToNative(created.result.returnValue);
  for (const sym of ['XLM', 'USDC', 'USDT']) {
    const d = await readCall(main.server, main.cfg, REFLECTOR_MAINNET, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(sym)])]);
    if (!d) throw new Error(`no mainnet Reflector price for ${sym}`);
    await run(Operation.invokeContractFunction({ contract: record.oracle, function: 'set_price', args: [xdr.ScVal.scvSymbol(sym), nativeToScVal(BigInt(d.price), { type: 'i128' })] }));
    console.log(`  price ${sym}: ${(Number(d.price) / 1e14).toFixed(4)} USD`);
  }
  writeFileSync('deployments/testnet-launch-quotes.json', JSON.stringify(record, null, 2) + '\n');
  console.log(`Test oracle ${record.oracle}; quotes saved to deployments/testnet-launch-quotes.json`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
