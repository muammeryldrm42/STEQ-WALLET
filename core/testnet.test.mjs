import { afterEach, describe, expect, it, vi } from 'vitest';
import { Account, Address, FeeBumpTransaction, Keypair, Networks, Operation, SorobanDataBuilder, StrKey, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { bytesToHex } from '@noble/hashes/utils.js';
import { INCLUSION_FEE_STROOPS, MAX_PLAIN_FEE_STROOPS, marginResourceFee, maxNetworkFee } from './fees.mjs';
import { NETWORKS, TX_LEDGERS } from './network.mjs';
import { enoughTestXlm, rentTimes } from './testnet.mjs';
import { courierSubmit, depositLimits, signVaultTxXdr } from './wallet.mjs';

const { testnet, mainnet } = NETWORKS;
const XLM = 10_000_000n;
const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
const op = () => Operation.invokeContractFunction({ contract, function: 'deploy', args: [] });

/** A small network: accounts with balances, a contract call that costs `resourceFee`, and a friendbot. */
function world({ resourceFee = 100_000n, courier = Keypair.random(), has = 10_000n * XLM, friendbot = true, retval = xdr.ScVal.scvVoid() } = {}) {
  const balance = new Map([[courier.publicKey(), has]]);
  const sent = [];
  let gifts = 0;
  vi.stubGlobal('fetch', async (url) => {
    const to = new URL(url).searchParams.get('addr');
    if (!friendbot) return { ok: false, status: 503 };
    if ((balance.get(to) ?? 0n) >= 10_000n * XLM) return { ok: false, status: 400 };
    gifts++;
    balance.set(to, (balance.get(to) ?? 0n) + 10_000n * XLM);
    return { ok: true, status: 200 };
  });
  const server = {
    getAccount: async (a) => new Account(a, '1'),
    getAccountEntry: async (a) => ({ balance: balance.get(a), numSubEntries: 0 }),
    getLatestLedger: async () => ({ sequence: 1000 }),
    simulateTransaction: async () => ({ _parsed: true, id: '1', latestLedger: 1000, events: [], minResourceFee: resourceFee.toString(), transactionData: new SorobanDataBuilder(), result: { auth: [], retval } }),
    sendTransaction: async (tx) => {
      sent.push(tx);
      const [first] = tx.operations ?? [];
      if (first?.type === 'accountMerge') {
        balance.set(first.destination, balance.get(first.destination) + balance.get(tx.source) - 100n);
        balance.delete(tx.source);
      }
      return { status: 'PENDING', hash: 'h' };
    },
    getTransaction: async (hash) => ({ status: sent.some((tx) => bytesToHex(tx.hash()) === hash) ? 'SUCCESS' : 'NOT_FOUND', resultXdr: { feeCharged: 1n } }),
  };
  return { server, courier, sent, balance, gifts: () => gifts };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a fee above 429 XLM', () => {
  const resourceFee = 1_100n * XLM; // what a new vault took on testnet on 22 December 2026

  it('is paid by a fee bump on testnet, for exactly the reviewed transaction', async () => {
    const { server, courier, sent } = world({ resourceFee });
    await courierSubmit(server, testnet, courier, op());
    expect(sent).toHaveLength(1);
    const [bump] = sent;
    expect(bump).toBeInstanceOf(FeeBumpTransaction);
    expect(BigInt(bump.fee)).toBe(maxNetworkFee(resourceFee)); // what a preview says
    expect(BigInt(bump.fee)).toBe(marginResourceFee(resourceFee) + 2n * INCLUSION_FEE_STROOPS);
    expect(bump.feeSource).toBe(courier.publicKey());
    const inner = bump.innerTransaction;
    expect(inner.source).toBe(courier.publicKey());
    expect(inner.operations[0].type).toBe('invokeHostFunction');
    expect(BigInt(inner.toEnvelope().value.tx.ext.value.resourceFee)).toBe(marginResourceFee(resourceFee));
    for (const tx of [bump, inner]) expect(courier.verify(tx.hash(), tx.signatures[0].signature)).toBe(true);
  });
  it('is never paid on mainnet, not even when someone approved it', async () => {
    const { server, courier, sent, gifts } = world({ resourceFee });
    await expect(courierSubmit(server, mainnet, courier, op())).rejects.toThrow();
    await expect(courierSubmit(server, mainnet, courier, op(), { maxFee: 9_000n * XLM })).rejects.toThrow();
    expect(sent).toHaveLength(0);
    expect(gifts()).toBe(0);
  });
  it('still has to be approved on testnet when a preview showed less', async () => {
    const { server, courier, sent } = world({ resourceFee });
    await expect(courierSubmit(server, testnet, courier, op(), { maxFee: 20n * XLM })).rejects.toThrow('went up');
    expect(sent).toHaveLength(0);
  });
  it('comes back to a website as a transaction it can submit', async () => {
    const { server, courier } = world({ resourceFee });
    const func = xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: 'mint', args: [] }));
    const text = await signVaultTxXdr(server, testnet, { courier, vault: contract, mlDsaSecret: new Uint8Array(0), hostFnXdr: func.toXdr('base64'), authXdr: [], maxFee: maxNetworkFee(resourceFee) });
    expect(TransactionBuilder.fromXDR(text, Networks.TESTNET)).toBeInstanceOf(FeeBumpTransaction);
  });
  it('is built again when the node was behind, like any other transaction', async () => {
    const { server, courier, sent } = world({ resourceFee });
    const send = server.sendTransaction;
    const inner = new xdr.InnerTransactionResult({ feeCharged: 0n, result: xdr.InnerTransactionResultResult.txBadSeq(), ext: xdr.InnerTransactionResultExt.v0() });
    const refused = xdr.TransactionResultResult.txFeeBumpInnerFailed(new xdr.InnerTransactionResultPair({ transactionHash: new Uint8Array(32), result: inner }));
    let first = true;
    server.sendTransaction = async (tx) => {
      if (!first) return send(tx);
      first = false;
      return { status: 'ERROR', errorResult: { result: refused, toXDR: () => '' } };
    };
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const done = courierSubmit(server, testnet, courier, op());
    await vi.runAllTimersAsync();
    await done;
    expect(sent).toHaveLength(1);
  });
  it('changes nothing below that', async () => {
    for (const cfg of [testnet, mainnet]) {
      const { server, courier, sent } = world({ resourceFee: 5n * XLM });
      await courierSubmit(server, cfg, courier, op());
      expect(sent[0]).not.toBeInstanceOf(FeeBumpTransaction);
      expect(BigInt(sent[0].fee)).toBe(marginResourceFee(5n * XLM) + INCLUSION_FEE_STROOPS);
    }
    expect(maxNetworkFee(300n * XLM)).toBeLessThan(MAX_PLAIN_FEE_STROOPS);
  });
});

describe('free test XLM', () => {
  const run = (w, needed) => enoughTestXlm(w.server, testnet, w.courier.publicKey(), needed, async () => w.balance.get(w.courier.publicKey()));

  it('is left alone while the courier has enough', async () => {
    const w = world({ has: 50n * XLM });
    await run(w, 49n * XLM);
    expect(w.gifts()).toBe(0);
  });
  it('fills the courier up once when that is enough', async () => {
    const w = world({ has: 50n * XLM });
    await run(w, 2_000n * XLM);
    expect(w.gifts()).toBe(1);
    expect(w.sent).toHaveLength(0);
  });
  it('comes through throwaway accounts for more', async () => {
    const w = world({ has: 50n * XLM });
    await run(w, 35_000n * XLM);
    expect(w.gifts()).toBe(4); // one directly, three passed on
    expect(w.sent.map((tx) => tx.operations[0].type)).toEqual(['accountMerge', 'accountMerge', 'accountMerge']);
    expect(w.balance.get(w.courier.publicKey())).toBeGreaterThan(35_000n * XLM);
  });
  it('covers what the transaction itself takes from the courier', async () => {
    const w = world({ has: 9_000n * XLM, resourceFee: 100n * XLM });
    await courierSubmit(w.server, testnet, w.courier, op(), { spends: 8_950n * XLM });
    expect(w.gifts()).toBe(1);
  });
  it('takes a while, so the transaction gets a new last ledger afterwards', async () => {
    const w = world({ has: 9_000n * XLM, resourceFee: 100n * XLM });
    let ledger = 1000;
    w.server.getLatestLedger = async () => ({ sequence: (ledger += 20) });
    const told = [];
    await courierSubmit(w.server, testnet, w.courier, op(), { spends: 8_950n * XLM, onSend: (s) => told.push({ ...s, before: w.sent.length }) });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0].ledgerBounds.maxLedger).toBe(1040 + TX_LEDGERS);
    expect(told).toEqual([{ hash: bytesToHex(w.sent[0].hash()), last: 1040 + TX_LEDGERS, before: 0 }]); // told before it left
  });
  it('says so when friendbot does not help', async () => {
    const w = world({ has: 50n * XLM, friendbot: false });
    await expect(run(w, 2_000n * XLM)).rejects.toThrow('friendbot');
    const far = world({ has: 50n * XLM });
    await expect(run(far, 900_000n * XLM)).rejects.toThrow('overfull');
    expect(far.gifts()).toBe(1);
  });
  it('does not exist on mainnet', async () => {
    const w = world({ has: 1n * XLM });
    await expect(enoughTestXlm(w.server, mainnet, w.courier.publicKey(), 5n * XLM, async () => 0n)).rejects.toThrow('testnet');
    expect(w.gifts()).toBe(0);
  });
});

describe('testnet prices', () => {
  const node = (gigabytes) => ({
    getLedgerEntries: async () => ({
      entries: [
        { val: { configSetting: { liveSorobanStateSizeWindow: [gigabytes, gigabytes].map((g) => BigInt(Math.round(g * 1e9))) } } },
        { val: { configSetting: { contractLedgerCost: { sorobanStateTargetSizeBytes: 7_000_000_000n, rentFee1KbSorobanStateSizeLow: -17_000n, rentFee1KbSorobanStateSizeHigh: 10_000n, sorobanStateRentFeeGrowthFactor: 5000 } } } },
      ],
    }),
  });
  it('are normal up to the target and climb steeply above it', async () => {
    expect(await rentTimes(node(3))).toBe(1);
    expect(await rentTimes(node(7))).toBe(1);
    expect(Math.round(await rentTimes(node(7.07)))).toBe(136);
  });
  it('make the courier keep more for its fees', async () => {
    const w = world({ has: 1_000n * XLM, retval: nativeToScVal(0n, { type: 'i128' }) });
    const max = async (times) => (await depositLimits(w.server, testnet, w.courier.publicKey(), times)).find((l) => l.code === 'XLM').max;
    expect((await max(1)) - (await max(100))).toBe(1_485_000_000n); // 1.5 XLM becomes 150
  });
});
