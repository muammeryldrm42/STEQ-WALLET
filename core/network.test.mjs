import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { Keypair, rpc } from '@stellar/stellar-sdk';
import { errorText, isMissing, resilient, sendAndWait } from './network.mjs';
import { accountXlm, countedPages, spendableXlm } from './wallet.mjs';

const node = (...answers) => {
  let n = 0;
  return { calls: () => n, async getX() { const a = answers[Math.min(n++, answers.length - 1)]; if (a === 'ok') return 'ok'; throw a; } };
};

describe('RPC errors', () => {
  it('asks another node when one reports its own error', async () => {
    const a = node({ code: -32603, message: 'internal error' });
    const b = node('ok');
    expect(await resilient([a, b]).getX()).toBe('ok');
    expect([a.calls(), b.calls()]).toEqual([1, 1]);
  });
  it('asks the next node when one answers with nothing at all', async () => {
    const empty = node(new TypeError('Cannot convert undefined or null to object')); // the SDK's words for an empty answer
    expect(await resilient([empty, node('ok')]).getX()).toBe('ok');
  });

  it('does not repeat a request the node calls invalid, and says why in words', async () => {
    const a = node({ code: -32602, message: 'limit must not exceed 10000' });
    await expect(resilient([a, node('ok')]).getX()).rejects.toThrow(/limit must not exceed/);
    expect(a.calls()).toBe(1);
  });
  it('asks a node with a longer memory when one no longer has the ledgers', async () => {
    const a = node({ code: -32600, message: 'startLedger must be within the ledger range: 100 - 200' });
    expect(await resilient([a, node('ok')]).getX()).toBe('ok');
    await expect(resilient([a, a]).getX()).rejects.toThrow('100 - 200'); // nobody has them: the answer says which ones exist
  });
  it('never shows [object Object]', () => {
    for (const e of [{ code: 1 }, { error: { message: 'x' } }, {}, null, undefined, 'text', new Error('y')]) expect(errorText(e)).not.toMatch(/object Object|undefined|null/);
  });
});

describe('a node that takes a request and never answers', () => {
  it('is left behind for the next one', async () => {
    const silent = createServer(() => {}).listen(0);
    try {
      const slow = new rpc.Server(`http://127.0.0.1:${silent.address().port}`, { timeout: 50, allowHttp: true });
      const next = { getLatestLedger: async () => ({ sequence: 7 }) };
      expect(await resilient([slow, next]).getLatestLedger()).toEqual({ sequence: 7 });
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  });

  // it may have passed the transaction on all the same, and the next node then finds the sequence number used
  const tx = { hash: () => new Uint8Array(32).fill(171) };
  const hash = 'ab'.repeat(32);
  const refused = (found) => ({
    sendTransaction: async () => ({ status: 'ERROR', hash, errorResult: { result: { type: 'txBadSeq' }, toXDR: () => 'xdr' } }),
    getTransaction: async (h) => ({ status: h === hash ? found : 'NOT_FOUND' }),
    pollTransaction: async () => ({ status: found, resultXdr: { feeCharged: 5n } }),
  });
  it('does not turn a payment that went through into a failure', async () => {
    expect(await sendAndWait(refused('SUCCESS'), tx)).toMatchObject({ hash, feeCharged: 5n });
  });
  it('still reports a transaction that was really refused', async () => {
    await expect(sendAndWait(refused('NOT_FOUND'), tx)).rejects.toThrow('txBadSeq');
    await expect(sendAndWait(refused('FAILED'), tx)).rejects.toThrow('FAILED');
  });
});

describe('reading an account', () => {
  const address = Keypair.random().publicKey();
  const busy = { response: { status: 429 }, message: 'Too Many Requests' };
  const full = { entries: [{ val: { type: 'account', value: { seqNum: 41n, balance: 50_000_000n, numSubEntries: 1 } } }] };
  const server = (...answers) => {
    let n = 0;
    return { calls: () => n, getAccount() {}, getAccountEntry() {}, getTrustline() {}, async getLedgerEntries() { const a = answers[Math.min(n++, answers.length - 1)]; if (a.entries) return a; throw a; } };
  };
  it('retries a busy node instead of calling the account missing', async () => {
    const s = resilient([server(busy), server(full)]);
    expect((await s.getAccount(address)).sequenceNumber()).toBe('41');
    expect(await spendableXlm(s, address)).toBe(50_000_000n - 15_000_000n - 1_000_000n);
  });
  it('asks a second node before calling a new account missing', async () => {
    expect((await resilient([server({ entries: [] }), server(full)]).getAccount(address)).sequenceNumber()).toBe('41');
  });
  it('still knows when there really is no account', async () => {
    const s = resilient([server({ entries: [] }), server({ entries: [] })]);
    await expect(s.getAccount(address)).rejects.toSatisfy(isMissing);
    expect(await accountXlm(s, {}, address)).toBe(null);
  });
  it('reports a failed read as a failure, never as an empty account', async () => {
    const s = resilient([server({ code: -32602, message: 'bad' })]);
    await expect(spendableXlm(s, address)).rejects.toThrow(/bad/);
    await expect(accountXlm(s, {}, address)).rejects.toThrow(/bad/);
  });
});

describe('pages ask a second node when the first is slow', () => {
  const later = (ms, v) => new Promise((r, no) => setTimeout(() => (v instanceof Error ? no(v) : r(v)), ms));
  /** a node that answers `value` after `ms`, or takes them from a list, and counts */
  const reader = (...answers) => {
    const n = { calls: 0 };
    const next = () => later(...answers[Math.min(n.calls++, answers.length - 1)]);
    return Object.assign(n, { getLedgerEntries: next, simulateTransaction: next, sendTransaction: next, pollTransaction: next, getEvents: next });
  };
  const at = (ledger, name) => ({ latestLedger: ledger, name });
  const page = (nodes, ledgers) => resilient(nodes, 6, { secondMs: 20, ledgers });

  it('leaves the second one alone while the first is quick', async () => {
    const [a, b] = [reader([1, at(9, 'a')]), reader([1, at(9, 'b')])];
    expect((await page([a, b]).getLedgerEntries()).name).toBe('a');
    await later(40);
    expect([a.calls, b.calls]).toEqual([1, 0]);
  });
  it('takes whoever answers first, and asks that one first from then on', async () => {
    const [a, b] = [reader([200, at(9, 'a')]), reader([1, at(9, 'b')])];
    const s = page([a, b]);
    expect((await s.getLedgerEntries()).name).toBe('b');
    expect((await s.simulateTransaction()).name).toBe('b');
    expect([a.calls, b.calls]).toEqual([1, 2]);
  });
  it('does not take a second answer that is older than what was seen', async () => {
    const ledgers = { newest: 100, ours: 0 };
    const [a, b] = [reader([60, at(100, 'a')]), reader([1, at(98, 'b')])];
    expect((await page([a, b], ledgers).getLedgerEntries()).name).toBe('a');
  });
  it("never shows the time before this wallet's own transaction", async () => {
    const ledgers = { newest: 0, ours: 0 };
    const sender = resilient([reader([1, { status: 'SUCCESS', ledger: 105, latestLedger: 105 }])], 4, { ledgers });
    await sender.pollTransaction('hash');
    expect(ledgers.ours).toBe(105);
    const [a, b] = [reader([1, at(104, 'old')]), reader([1, at(105, 'new')])];
    expect((await page([a, b], ledgers).getLedgerEntries()).name).toBe('new');
  });
  it('waits for the first when the second fails, and moves on when both do', async () => {
    const s = page([reader([50, at(9, 'a')]), reader([1, new Error('network down')])]);
    expect((await s.getLedgerEntries()).name).toBe('a');
    const t = page([reader([40, new Error('timeout')], [1, at(9, 'a')]), reader([1, new Error('timeout')], [1, at(9, 'b')])]);
    expect(['a', 'b']).toContain((await t.getLedgerEntries()).name);
  });
  it('never sends anything twice, and the way to sign and send asks one node at a time', async () => {
    const [a, b] = [reader([60, at(9, 'a')]), reader([1, at(9, 'b')])];
    expect((await page([a, b]).sendTransaction()).name).toBe('a');
    expect((await page([a, b]).getEvents()).name).toBe('a');
    expect((await resilient([a, b]).simulateTransaction()).name).toBe('a');
    expect((await resilient([a, b]).getLedgerEntries()).name).toBe('a');
    expect(b.calls).toBe(0);
  });
});

describe('lists in pages', () => {
  const pages = { 0: ['a', 'b'], 2: ['c', 'd'], 4: ['e'] };
  it('asks for the number and the first page together, then for the rest', async () => {
    const asked = [];
    const at = async (start) => (asked.push(start), pages[start] ?? []);
    expect(await countedPages(Promise.resolve(5n), at, 2, 500, 'no')).toEqual({ total: 5, pages: [['a', 'b'], ['c', 'd'], ['e']], partial: false });
    expect(asked).toEqual([0, 2, 4]);
    expect(await countedPages(Promise.resolve(5n), at, 2, 3, 'no')).toMatchObject({ total: 5, pages: [['a', 'b'], ['c', 'd']] });
    expect(await countedPages(Promise.resolve(0n), at, 2, 500, 'no')).toEqual({ total: 0, pages: [], partial: false });
  });
  it('says when a page is missing, and fails without the number', async () => {
    expect(await countedPages(Promise.resolve(5n), async (s) => (s === 2 ? undefined : pages[s]), 2, 500, 'no')).toEqual({ total: 5, pages: [['a', 'b'], ['e']], partial: true });
    await expect(countedPages(Promise.resolve(undefined), async () => [], 2, 500, 'could not read')).rejects.toThrow('could not read');
  });
});
