// What the vault's key signs comes back from a network node. These tests let the node answer wrongly.
import { Account, Address, Keypair, nativeToScVal, Networks, StrKey, xdr } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import { prepareVaultRotate, prepareVaultSwap, prepareVaultTransfer, sendPreparedVaultTx } from './wallet.mjs';

const at = (b) => StrKey.encodeContract(new Uint8Array(32).fill(b));
const G = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));
const [vault, token] = [at(1), at(2)];
const key = (b) => new Uint8Array(2592).fill(b);

/** An authorization as a node sends it back from the simulation. */
function entry(who, contract, fn, args, subs = []) {
  const call = (c, f, a, s = []) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(c).toScAddress(), functionName: f, args: a })),
      subInvocations: s,
    });
  const credentials = who
    ? xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: Address.fromString(who).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }))
    : xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: call(contract, fn, args, subs.map((s) => call(...s))) });
}
const bytes = (b) => nativeToScVal(key(b), { type: 'bytes' });
const transfer = (from, to, units) => [token, 'transfer', [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(units, { type: 'i128' })]];
const pay = transfer(vault, G, 5n);
const good = entry(vault, vault, 'rotate_key', [bytes(5)]);
const cfg = { name: 'testnet', passphrase: Networks.TESTNET };
const node = (auth) => ({ getAccount: async () => new Account(G, '1'), simulateTransaction: async () => ({ result: { auth }, minResourceFee: '1000' }) });
const prepare = (...auth) => prepareVaultRotate(node(auth), cfg, { courierPub: G, vault, newPublicKey: key(5) });
const send = (...auth) => prepareVaultTransfer(node(auth), cfg, { courierPub: G, vault, sac: token, to: G, units: 5n });

it('a key change that a node confirms is prepared as it is', async () => {
  const p = await prepare(good);
  expect(p.authXdr).toEqual([good.toXdr('base64')]);
  expect(p.calls).toMatchObject([{ contract: vault, fn: 'rotate_key' }]);
});

it('anything else a node sends back instead of the key change is not signed', async () => {
  const wrong = {
    'another key': [entry(vault, vault, 'rotate_key', [bytes(6)])],
    'a payment': [entry(vault, ...pay)],
    'a payment next to it': [good, entry(vault, ...pay)],
    'a payment inside it': [entry(vault, vault, 'rotate_key', [bytes(5)], [pay])],
    'a payment by the courier next to it': [good, entry(null, ...pay)],
    'the same for another vault': [entry(at(3), vault, 'rotate_key', [bytes(5)])],
    nothing: [],
  };
  for (const [what, auth] of Object.entries(wrong)) await expect(prepare(...auth), what).rejects.toThrow('Nothing was signed');
});

it('a payment is prepared as it is, one that a token contract widens inside included, which the caller checks', async () => {
  expect((await send(entry(vault, ...pay))).calls).toMatchObject([{ contract: token, fn: 'transfer', subs: [] }]);
  expect((await send()).calls).toEqual([]); // a contract may ask for nothing at all
  expect((await send(entry(vault, ...pay, [transfer(vault, at(4), 9n)]))).calls[0].subs).toHaveLength(1);
});

it('for a payment or a swap, anything but that very call is not signed', async () => {
  const wrong = {
    'another receiver': [entry(vault, ...transfer(vault, at(4), 5n))],
    'another amount': [entry(vault, ...transfer(vault, G, 6n))],
    'the same payment twice': [entry(vault, ...pay), entry(vault, ...pay)],
    'a new key for the vault': [entry(vault, vault, 'rotate_key', [bytes(6)])],
    'a payment by the courier next to it': [entry(vault, ...pay), entry(null, ...transfer(G, at(4), 5n))],
    'only a payment by the courier': [entry(null, ...transfer(G, at(4), 5n))],
    'the same for another vault': [entry(at(3), ...pay)],
  };
  const swap = (...auth) => prepareVaultSwap(node(auth), cfg, { courierPub: G, vault, fromSac: token, toSac: at(5), units: 5n, minOut: 1n, deadlineSec: 1 });
  const onAquarius = (...auth) => prepareVaultSwap(node(auth), cfg, { courierPub: G, vault, fromSac: token, toSac: at(5), units: 5n, minOut: 1n, deadlineSec: 1, venue: 'aquarius', chain: [{ tokens: [token, at(5)], pool: '07'.repeat(32), tokenOut: at(5) }] });
  for (const [what, auth] of Object.entries(wrong)) {
    await expect(send(...auth), what).rejects.toThrow('Nothing was signed');
    await expect(swap(...auth), what).rejects.toThrow('Nothing was signed');
    await expect(onAquarius(...auth), what).rejects.toThrow('Nothing was signed');
  }
});

it('the last step before the signature checks it again', async () => {
  const courier = Keypair.random();
  const { hostFnXdr } = await send(entry(vault, ...pay));
  let asked = 0;
  const server = { getLatestLedger: async () => (asked++, { sequence: 1 }) };
  const tampered = [entry(vault, ...transfer(vault, at(4), 5n)).toXdr('base64')];
  await expect(sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret: new Uint8Array(0), hostFnXdr, authXdr: tampered })).rejects.toThrow('Nothing was signed');
  expect(asked).toBe(0); // it stopped before the step that signs
});
