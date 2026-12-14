// End-to-end check on a live network (testnet by default):
//   1. derive an ML-DSA-65 key from a fresh random seed
//   2. deploy a vault for it through the factory
//   3. fund the vault with XLM
//   4. move XLM OUT of the vault with an ML-DSA-65 signed authorization
//   5. replay the same signed authorization and expect the network to refuse it
//   6. try a transfer signed by a different ML-DSA key and expect a refusal
//   7. swap XLM to USDC on Soroswap from the vault
//
//   npm run e2e:testnet
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Keypair, Operation, Asset, Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot } from '../core/network.mjs';
import { deriveVaultKeys, signVaultEntries, SIGNATURE_TTL_LEDGERS, describeInvocation } from '../core/steq-core.mjs';
import { knownAssets, quoteSwap, prepareVaultSwap, sendPreparedVaultTx, tokenBalance } from '../core/wallet.mjs';

const network = process.argv[2] ?? 'testnet';
if (network !== 'testnet') {
  console.error('the e2e script only runs on testnet');
  process.exit(1);
}

const deployment = JSON.parse(readFileSync(`deployments/${network}.json`, 'utf8'));
const XLM = (n) => BigInt(Math.round(n * 1e7));

async function main() {
  const { server, cfg } = await connect(network, process.env.STELLAR_RPC_URL);
  const xlmSac = Asset.native().contractId(cfg.passphrase);
  const report = { network, factory: deployment.factory, at: new Date().toISOString(), tx: {} };
  const link = (h) => `${cfg.explorer}/tx/${h}`;

  // Courier (fee payer) and a recipient, both plain testnet accounts.
  const courier = Keypair.random();
  const recipient = Keypair.random();
  await friendbot(cfg, courier.publicKey());
  await friendbot(cfg, recipient.publicKey());
  console.log(`courier   ${courier.publicKey()}`);
  console.log(`recipient ${recipient.publicKey()}`);

  const invoke = (contract, fn, args) =>
    Operation.invokeContractFunction({ contract, function: fn, args });

  async function submit(label, op) {
    const account = await server.getAccount(courier.publicKey());
    const tx = newTx(account, cfg).addOperation(op).build();
    const prepared = await server.prepareTransaction(tx);
    prepared.sign(courier);
    const { hash, result } = await sendAndWait(server, prepared);
    report.tx[label] = hash;
    console.log(`  ${label}: ${link(hash)}`);
    return result;
  }

  // 1. key
  const owner = deriveVaultKeys(randomBytes(64));
  const pkArg = nativeToScVal(Buffer.from(owner.publicKey), { type: 'bytes' });

  // 2. vault
  console.log('Deploying vault through the factory...');
  const deployed = await submit('deploy_vault', invoke(deployment.factory, 'deploy', [pkArg]));
  const vault = scValToNative(deployed.returnValue);
  report.vault = vault;
  console.log(`  vault ${vault}`);

  // 3. fund
  console.log('Funding the vault with 50 XLM...');
  await submit(
    'fund_vault',
    invoke(xlmSac, 'transfer', [
      Address.fromString(courier.publicKey()).toScVal(),
      Address.fromString(vault).toScVal(),
      nativeToScVal(XLM(50), { type: 'i128' }),
    ]),
  );

  // 4. ML-DSA signed transfer out of the vault
  async function signedTransfer(signerKeys, amount) {
    const op = invoke(xlmSac, 'transfer', [
      Address.fromString(vault).toScVal(),
      Address.fromString(recipient.publicKey()).toScVal(),
      nativeToScVal(amount, { type: 'i128' }),
    ]);
    const account = await server.getAccount(courier.publicKey());
    const draft = newTx(account, cfg).addOperation(op).build();
    const sim = await server.simulateTransaction(draft);
    if (!sim.result) throw new Error(`simulation failed: ${sim.error}`);
    const latest = await server.getLatestLedger();
    const signedAuth = await signVaultEntries(
      sim.result.auth,
      vault,
      signerKeys.secretKey,
      latest.sequence + SIGNATURE_TTL_LEDGERS,
      cfg.passphrase,
    );
    const hostFn = draft.operations[0].func;
    return { hostFn, signedAuth };
  }

  async function submitSigned(label, hostFn, auth) {
    const account = await server.getAccount(courier.publicKey());
    const tx = newTx(account, cfg).addOperation(Operation.invokeHostFunction({ func: hostFn, auth })).build();
    const prepared = await server.prepareTransaction(tx);
    prepared.sign(courier);
    const { hash } = await sendAndWait(server, prepared);
    report.tx[label] = hash;
    console.log(`  ${label}: ${link(hash)}`);
  }

  console.log('Sending 10 XLM out of the vault with an ML-DSA-65 signature...');
  const first = await signedTransfer(owner, XLM(10));
  console.log('  authorizes: ' + first.signedAuth.flatMap((e) => describeInvocation(e.rootInvocation)).join(' | '));
  const before = await balance(server, cfg, xlmSac, recipient.publicKey(), courier);
  await submitSigned('ml_dsa_transfer', first.hostFn, first.signedAuth);
  const after = await balance(server, cfg, xlmSac, recipient.publicKey(), courier);
  const received = after - before;
  console.log(`  recipient received ${Number(received) / 1e7} XLM`);
  if (received !== XLM(10)) throw new Error('recipient did not receive 10 XLM');

  // 5. replay
  console.log('Replaying the same signed authorization (must fail)...');
  report.replay_rejected = await expectFailure(() => submitSigned('replay', first.hostFn, first.signedAuth));

  // 6. wrong key
  console.log('Signing with a different ML-DSA key (must fail)...');
  const attacker = deriveVaultKeys(randomBytes(64));
  report.wrong_key_rejected = await expectFailure(async () => {
    const forged = await signedTransfer(attacker, XLM(10));
    await submitSigned('forged', forged.hostFn, forged.signedAuth);
  });

  // 7. swap from the vault through Soroswap, signed with ML-DSA-65
  console.log('Swapping 5 XLM to USDC on Soroswap from the vault (0.5% slippage)...');
  const usdc = knownAssets(cfg).find((a) => a.code === 'USDC');
  const { out } = await quoteSwap(server, cfg, { fromSac: xlmSac, toSac: usdc.sac, units: XLM(5) });
  const minOut = (out * 9950n) / 10000n;
  const swap = await prepareVaultSwap(server, cfg, {
    courierPub: courier.publicKey(),
    vault,
    fromSac: xlmSac,
    toSac: usdc.sac,
    units: XLM(5),
    minOut,
    deadlineSec: Math.floor(Date.now() / 1000) + 300,
  });
  const usdcBefore = await tokenBalance(server, cfg, usdc.sac, vault);
  const swapped = await sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: owner.secretKey, ...swap });
  report.tx.soroswap_swap = swapped.hash;
  console.log(`  soroswap_swap: ${link(swapped.hash)}`);
  const gotUsdc = (await tokenBalance(server, cfg, usdc.sac, vault)) - usdcBefore;
  console.log(`  vault received ${Number(gotUsdc) / 1e7} USDC (minimum was ${Number(minOut) / 1e7})`);
  if (gotUsdc < minOut) throw new Error('swap paid less than the minimum');

  writeFileSync(`deployments/${network}-e2e.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nAll checks passed. Report saved to deployments/${network}-e2e.json`);
}

async function expectFailure(fn) {
  try {
    await fn();
  } catch (e) {
    console.log(`  refused as expected (${String(e.message ?? e).slice(0, 80)})`);
    return true;
  }
  throw new Error('a transaction that should have failed went through');
}

async function balance(server, cfg, sac, who, courier) {
  const account = await server.getAccount(courier.publicKey());
  const tx = newTx(account, cfg)
    .addOperation(Operation.invokeContractFunction({ contract: sac, function: 'balance', args: [Address.fromString(who).toScVal()] }))
    .build();
  const sim = await server.simulateTransaction(tx);
  return BigInt(scValToNative(sim.result.retval));
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
