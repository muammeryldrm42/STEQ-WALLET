// dApp signing (SEP-43) end to end on testnet, with fresh keys and no secrets.
//
//   npm run e2e:dapp
//
// It does from Node what the extension does when a website asks it to sign:
//   1. deploy a vault, fund it with 20 XLM
//   2. signTransaction: a "dApp" builds a transfer out of the vault with its own
//      placeholder source; the wallet keeps only the contract call, simulates it
//      again with the courier, signs the vault's auth with ML-DSA-87 and returns
//      a ready transaction; the "dApp" submits it
//   3. signAuthEntry: the "dApp" sends only the authorization preimage; the wallet
//      returns the raw ML-DSA-87 signature and the dApp puts it in the entry
//   4. signMessage (SEP-53): signature checked against the vault's on-chain public_key()
//   5. refusals: a call into the vault itself (rotate_key) and a call that needs the
//      courier's own authorization are both rejected before anything is signed
//
// Results go to deployments/testnet-dapp.json.
import { writeFileSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Account, Address, Keypair, Operation, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { connect, newTx, sendAndWait, friendbot } from '../core/network.mjs';
import {
  deriveVaultKeys,
  signVaultMessage,
  verifyVaultMessage,
  signVaultPreimage,
  SIGNATURE_TTL_LEDGERS,
} from '../core/steq-core.mjs';
import { knownAssets, deployVault, depositToVault, prepareDappCall, signVaultTxXdr, readCall, tokenBalance, formatUnits, parseUnits } from '../core/wallet.mjs';
import { buildAuthorizationEntryPreimage } from '@stellar/stellar-sdk';

async function main() {
  const { server, cfg } = await connect('testnet', process.env.STELLAR_RPC_URL);
  const { factory } = JSON.parse(readFileSync('deployments/testnet.json', 'utf8'));
  const [XLM] = knownAssets(cfg);
  const courier = Keypair.random();
  const dappUser = Keypair.random(); // only used as the "dApp's" recipient
  await friendbot(cfg, courier.publicKey());
  await friendbot(cfg, dappUser.publicKey());
  const owner = deriveVaultKeys(randomBytes(64), 0);
  const report = { network: 'testnet', factory, courier: courier.publicKey(), at: new Date().toISOString(), tx: {}, checks: {} };
  const log = (label, hash) => {
    report.tx[label] = hash;
    console.log(`  ${label}: ${cfg.explorer}/tx/${hash}`);
  };

  console.log('Deploying a vault and funding it...');
  const d = await deployVault(server, cfg, courier, factory, owner.publicKey);
  const vault = d.vault;
  report.vault = vault;
  log('deploy_vault', d.hash);
  log('deposit', (await depositToVault(server, cfg, courier, vault, 'XLM', parseUnits('20'))).hash);

  // What a dApp does: build a transaction with SOME source account it knows.
  const dappTx = (op) =>
    new TransactionBuilder(new Account(dappUser.publicKey(), '0'), { fee: '100', networkPassphrase: cfg.passphrase })
      .addOperation(op)
      .setTimeout(300)
      .build()
      .toXDR();
  const transferOp = (to, amount) =>
    Operation.invokeContractFunction({
      contract: XLM.sac,
      function: 'transfer',
      args: [Address.fromString(vault).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(parseUnits(amount), { type: 'i128' })],
    });
  const funcOf = (txXdr) => TransactionBuilder.fromXDR(txXdr, cfg.passphrase).operations[0].func;

  console.log('signTransaction: dApp asks for a 2 XLM transfer from the vault...');
  const before = await tokenBalance(server, cfg, XLM.sac, dappUser.publicKey());
  const prep = await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func: funcOf(dappTx(transferOp(dappUser.publicKey(), '2'))) });
  const signedTxXdr = await signVaultTxXdr(server, cfg, { courier, vault, mlDsaSecret: owner.secretKey, ...prep });
  // the dApp submits the returned transaction itself
  const { hash: h1 } = await sendAndWait(server, TransactionBuilder.fromXDR(signedTxXdr, cfg.passphrase));
  log('sign_transaction_transfer', h1);
  const got = (await tokenBalance(server, cfg, XLM.sac, dappUser.publicKey())) - before;
  if (got !== parseUnits('2')) throw new Error(`recipient got ${formatUnits(got)} XLM, expected 2`);
  report.checks.sign_transaction = 'recipient received exactly 2 XLM';

  console.log('signAuthEntry: dApp signs only the authorization, then builds its own transaction...');
  {
    // The dApp simulates with its own fee payer (here: a separate funded account).
    const payer = Keypair.random();
    await friendbot(cfg, payer.publicKey());
    const op = transferOp(dappUser.publicKey(), '1');
    const sim = await server.simulateTransaction(newTx(await server.getAccount(payer.publicKey()), cfg).addOperation(op).build());
    const entry = sim.result.auth[0];
    const latest = await server.getLatestLedger();
    const until = latest.sequence + SIGNATURE_TTL_LEDGERS;
    const preimage = buildAuthorizationEntryPreimage(entry, until, cfg.passphrase);
    // --- wallet side: receives preimage XDR (base64), returns the signature (base64)
    const signedAuthEntry = Buffer.from(signVaultPreimage(xdr.HashIdPreimage.fromXdr(preimage.toXdr('base64'), 'base64'), owner.secretKey, cfg.passphrase, vault)).toString('base64');
    // --- dApp side: put the signature into the entry it already has
    const { authorizeEntry } = await import('@stellar/stellar-sdk');
    const signedEntry = await authorizeEntry(entry, async () => ({ signatureScVal: xdr.ScVal.scvBytes(Buffer.from(signedAuthEntry, 'base64')), address: vault }), until, cfg.passphrase);
    const tx = newTx(await server.getAccount(payer.publicKey()), cfg).addOperation(Operation.invokeHostFunction({ func: op.body.invokeHostFunctionOp?.hostFunction ?? funcOf(dappTx(op)), auth: [signedEntry] })).build();
    const ready = await server.prepareTransaction(tx);
    ready.sign(payer);
    log('sign_auth_entry_transfer', (await sendAndWait(server, ready)).hash);
    report.checks.sign_auth_entry = 'transfer authorized by a detached ML-DSA-87 signature, fee paid by the dApp';
  }

  console.log('signMessage (SEP-53): checked against the vault public_key() on chain...');
  {
    const message = `Sign in to example.org\nnonce ${randomBytes(8).toString('hex')}`;
    const sig = signVaultMessage(message, owner.secretKey);
    const onChainKey = await readCall(server, cfg, vault, 'public_key');
    const ok = verifyVaultMessage(message, sig, new Uint8Array(onChainKey));
    const forged = verifyVaultMessage(message + '!', sig, new Uint8Array(onChainKey));
    if (!ok || forged) throw new Error('message signature check failed');
    report.checks.sign_message = 'valid for the signed text, invalid for a changed text';
    console.log('  verified with the key read from the vault contract');
  }

  console.log('Refusals...');
  for (const [label, op] of [
    ['rotate_key', Operation.invokeContractFunction({ contract: vault, function: 'rotate_key', args: [xdr.ScVal.scvBytes(Buffer.alloc(2592, 1))] })],
    [
      'courier_auth',
      Operation.invokeContractFunction({
        contract: XLM.sac,
        function: 'transfer',
        args: [Address.fromString(courier.publicKey()).toScVal(), Address.fromString(dappUser.publicKey()).toScVal(), nativeToScVal(parseUnits('1'), { type: 'i128' })],
      }),
    ],
  ]) {
    try {
      await prepareDappCall(server, cfg, { courierPub: courier.publicKey(), vault, func: funcOf(dappTx(op)) });
      throw new Error(`REFUSAL MISSING for ${label}`);
    } catch (e) {
      if (String(e.message).startsWith('REFUSAL MISSING')) throw e;
      report.checks[`refused_${label}`] = e.message;
      console.log(`  ${label}: refused (${e.message.slice(0, 80)})`);
    }
  }

  writeFileSync('deployments/testnet-dapp.json', JSON.stringify(report, null, 2) + '\n');
  console.log('\nAll dApp checks passed. Report saved to deployments/testnet-dapp.json');
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
