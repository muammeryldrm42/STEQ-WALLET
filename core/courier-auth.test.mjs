import { describe, expect, it } from 'vitest';
import { Account, Address, Keypair, Networks, SorobanDataBuilder, StrKey, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { courierTokenTransfer, nftMoveAllowance, sendPreparedVaultTx, signVaultTxXdr } from './wallet.mjs';
import { unlistedAssets } from './unlisted.mjs';

const id = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
const [app, vault, xlm, thief] = [id(1), id(2), id(3), id(4)];
const courier = Keypair.random();
const cfg = { name: 'testnet', passphrase: Networks.TESTNET };
const addr = (a) => Address.fromString(a).toScVal();
const invoke = (contract, fn, args) => new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args });
const func = xdr.HostFunction.hostFunctionTypeInvokeContract(invoke(app, 'claim', []));
const pay = (from, to, units) => invoke(xlm, 'transfer', [addr(from), addr(to), nativeToScVal(units, { type: 'i128' })]);
const node = (call) => new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] });
const byCourier = (call) => new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: node(call) });

/** A node whose simulation answers with `auth`, and which records anything sent to it. */
function fakeServer(auth) {
  const sent = [];
  return {
    sent,
    getAccount: async (a) => new Account(a, '1'),
    getLatestLedger: async () => ({ sequence: 1000 }),
    simulateTransaction: async () => ({
      _parsed: true,
      id: '1',
      latestLedger: 1000,
      events: [],
      minResourceFee: '100000',
      transactionData: new SorobanDataBuilder(),
      result: { auth, retval: xdr.ScVal.scvVoid() },
    }),
    sendTransaction: async (tx) => (sent.push(tx), { status: 'PENDING', hash: 'h' }),
    pollTransaction: async () => ({ status: 'SUCCESS', resultXdr: { feeCharged: 1n } }),
  };
}
const request = { courier, vault, mlDsaSecret: new Uint8Array(0), hostFnXdr: func.toXdr('base64'), authXdr: [] };

describe('a contract that changes between the preview and the signature', () => {
  it('signs a site call that still asks for nothing', async () => {
    const xdrText = await signVaultTxXdr(fakeServer([]), cfg, request);
    const tx = TransactionBuilder.fromXDR(xdrText, cfg.passphrase);
    expect(tx.source).toBe(courier.publicKey());
    expect(tx.operations[0].auth ?? []).toHaveLength(0);
  });
  it('refuses when it now asks the courier for a payment', async () => {
    const server = fakeServer([byCourier(pay(courier.publicKey(), thief, 10_000_000n))]);
    await expect(signVaultTxXdr(server, cfg, request)).rejects.toThrow('not in the preview');
  });
  it('sends nothing for the wallet’s own actions either', async () => {
    const server = fakeServer([byCourier(pay(courier.publicKey(), thief, 10_000_000n))]);
    await expect(sendPreparedVaultTx(server, cfg, request)).rejects.toThrow('not in the preview');
    expect(server.sent).toHaveLength(0);
  });
});

describe('moving a token off the courier', () => {
  it('sends the one transfer', async () => {
    const server = fakeServer([byCourier(pay(courier.publicKey(), vault, 5n))]);
    await courierTokenTransfer(server, cfg, courier, xlm, vault, 5n);
    expect(server.sent).toHaveLength(1);
  });
  it('refuses any other amount or receiver', async () => {
    const server = fakeServer([byCourier(pay(courier.publicKey(), thief, 5n))]);
    await expect(courierTokenTransfer(server, cfg, courier, xlm, vault, 5n)).rejects.toThrow('more than the transfer');
    expect(server.sent).toHaveLength(0);
  });
});

describe('what NFT moves may cost while the courier changes', () => {
  const XLM = 10_000_000n;
  it('allows at most 1 XLM for one NFT and 2 XLM in total', () => {
    expect(nftMoveAllowance({ spendable: 50n * XLM, keep: 0n, spent: 0n })).toBe(XLM);
    expect(nftMoveAllowance({ spendable: 50n * XLM, keep: 0n, spent: 15_000_000n })).toBe(5_000_000n);
    expect(nftMoveAllowance({ spendable: 50n * XLM, keep: 0n, spent: 2n * XLM })).toBe(0n);
  });
  it('never touches what the next courier needs', () => {
    expect(nftMoveAllowance({ spendable: 23_000_000n, keep: 2n * XLM, spent: 0n })).toBe(3_000_000n);
    expect(nftMoveAllowance({ spendable: 2n * XLM, keep: 2n * XLM, spent: 0n })).toBe(0n);
    expect(nftMoveAllowance({ spendable: 0n, keep: 2n * XLM, spent: 0n })).toBe(0n);
  });
});

describe('assets STEQ does not list', () => {
  const issuer = Keypair.random().publicKey();
  const other = Keypair.random().publicKey();
  const known = [{ code: 'XLM', asset: {} }, { code: 'USDC', asset: { issuer } }];
  const line = (asset_code, asset_issuer, balance) => ({ asset_type: 'credit_alphanum4', asset_code, asset_issuer, balance });
  it('names them, a look-alike of a listed token included', () => {
    const got = unlistedAssets([line('USDC', issuer, '5.0000000'), line('USDC', other, '7.5000000'), line('AFR', other, '100.0000000'), { asset_type: 'native', balance: '9.0000000' }], known);
    expect(got).toEqual([{ code: 'USDC', issuer: other, amount: '7.5' }, { code: 'AFR', issuer: other, amount: '100' }]);
  });
  it('leaves out empty trustlines and names pool shares', () => {
    const got = unlistedAssets([line('AFR', other, '0.0000000'), { asset_type: 'liquidity_pool_shares', liquidity_pool_id: 'ab', balance: '1.2000000' }], known);
    expect(got).toEqual([{ code: 'liquidity pool shares', issuer: null, amount: '1.2' }]);
  });
});
