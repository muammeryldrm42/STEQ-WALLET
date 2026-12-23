import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Keypair, rpc } from '@stellar/stellar-sdk';
import { errorText, isMissing, lookUp, NotTakenError, resilient, sendAndWait, TX_LEDGERS, UndecidedError } from './network.mjs';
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
  it('asks the next node when the connection drops, in the words of Chrome and of Node', async () => {
    for (const message of ['Failed to fetch', 'fetch failed']) expect(await resilient([node(new TypeError(message)), node('ok')]).getX()).toBe('ok');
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

describe('the newest ledger', () => {
  it('is read from the short health report, never from the call that sends the whole ledger', async () => {
    const node = { getHealth: async () => ({ status: 'healthy', latestLedger: 66139997 }), getLatestLedger: vi.fn() };
    expect(await resilient([node]).getLatestLedger()).toEqual({ sequence: 66139997 });
    expect(node.getLatestLedger).not.toHaveBeenCalled();
  });
  it('comes from the next node when one says that it is behind', async () => {
    const behind = { getHealth: async () => Promise.reject({ code: -32603, message: 'latency (45s) since last known ledger closed is too high (>30s)' }) };
    expect(await resilient([behind, { getHealth: async () => ({ latestLedger: 8 }) }]).getLatestLedger()).toEqual({ sequence: 8 });
  });
});

describe('a node that takes a request and never answers', () => {
  it('is left behind for the next one', async () => {
    const silent = createServer(() => {}).listen(0);
    try {
      const slow = new rpc.Server(`http://127.0.0.1:${silent.address().port}`, { timeout: 50, allowHttp: true });
      const next = { getHealth: async () => ({ status: 'healthy', latestLedger: 7 }) };
      expect(await resilient([slow, next]).getHealth()).toMatchObject({ latestLedger: 7 });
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
    getTransaction: async (h) => ({ status: h === hash ? found : 'NOT_FOUND', resultXdr: { feeCharged: 5n } }),
  });
  it('does not turn a payment that went through into a failure', async () => {
    expect(await sendAndWait(refused('SUCCESS'), tx)).toMatchObject({ hash, feeCharged: 5n });
  });
  it('still reports a transaction that was really refused', async () => {
    await expect(sendAndWait(refused('NOT_FOUND'), tx)).rejects.toThrow('txBadSeq');
    await expect(sendAndWait(refused('FAILED'), tx)).rejects.toThrow('FAILED');
  });
});

describe('what became of a transaction', () => {
  const hash = 'cd'.repeat(32);
  const tx = { hash: () => new Uint8Array(32).fill(205), timeBounds: { maxTime: '0' } };
  /** a ledger that closes with every question; `lands` is when the transaction gets in */
  const ledger = ({ lands = Infinity, status = 'PENDING', oldest = 1 } = {}) => {
    const s = { now: 100, offers: 0, lands, given: new Set() };
    return Object.assign(s, {
      sendTransaction: async (t) => (s.offers++, s.given.add(t), typeof status === 'function' ? status(s.offers) : { status }),
      getLatestLedger: async () => ({ sequence: s.now }),
      getTransaction: async () => (s.now++, { status: s.now >= s.lands ? 'SUCCESS' : 'NOT_FOUND', latestLedger: s.now, oldestLedger: oldest, ledger: s.lands, resultXdr: { feeCharged: 7n } }),
    });
  };
  const fast = async (run) => {
    vi.useFakeTimers();
    const p = run().then((v) => ({ v }), (e) => ({ e }));
    await vi.runAllTimersAsync();
    const { v, e } = await p;
    if (e) throw e;
    return v;
  };
  afterEach(() => {
    vi.useRealTimers();
  });
  const last = 100 + TX_LEDGERS;

  it('is awaited as long as it can still go through', async () => {
    const s = ledger({ lands: last });
    expect(await fast(() => sendAndWait(s, tx, { last }))).toMatchObject({ hash, feeCharged: 7n });
    expect([...s.given]).toEqual([tx]);
  });
  it('is handed over again when the network drops it, as the very same transaction', async () => {
    const s = ledger({ status: (n) => (n === 2 && (s.lands = s.now + 2), n === 1 ? { status: 'PENDING' } : { status: 'ERROR', errorResult: { result: { type: 'txBadSeq' } } }) });
    expect((await fast(() => sendAndWait(s, tx, { last }))).hash).toBe(hash); // and a refusal of the second offer means nothing
    expect([s.offers, ...s.given]).toEqual([2, tx]);
  });
  it('is not held up by a node that takes the second offer and never answers', async () => {
    const s = ledger({ lands: 110, status: (n) => (n === 1 ? { status: 'PENDING' } : new Promise(() => {})) });
    expect((await fast(() => sendAndWait(s, tx, { last }))).hash).toBe(hash);
    expect(s.offers).toBeGreaterThan(1);
  });
  it('is a certain no only after its last ledger has passed', async () => {
    const s = ledger();
    await expect(fast(() => sendAndWait(s, tx, { last }))).rejects.toThrow(NotTakenError);
    expect(s.now).toBe(last + 1);
  });
  it('is open when nobody answers, and says not to send it again', async () => {
    const s = ledger();
    s.getTransaction = async () => {
      throw new Error('offline');
    };
    await expect(fast(() => sendAndWait(s, tx, { last }))).rejects.toThrow(UndecidedError);
    expect([...s.given]).toEqual([tx]);
  });
  it('is offered again when a node was too busy to take it, or did not answer', async () => {
    const busy = ledger({ lands: 104, status: (n) => (n < 3 ? { status: 'TRY_AGAIN_LATER' } : { status: 'PENDING' }) });
    expect((await fast(() => sendAndWait(busy, tx, { last }))).hash).toBe(hash);
    expect(busy.offers).toBe(3);
    const silent = ledger({ lands: 103, status: () => { throw new Error('timeout'); } }); // it had passed it on all the same
    expect((await fast(() => sendAndWait(silent, tx, { last }))).hash).toBe(hash);
  });
  it('is written down before it leaves', async () => {
    const s = ledger({ lands: 102 });
    const told = [];
    await fast(() => sendAndWait(s, tx, { last, onSend: async (x) => void told.push({ ...x, offers: s.offers }) }));
    expect(told).toEqual([{ hash, last, offers: 0 }]);
    const refusedNote = ledger();
    await expect(sendAndWait(refusedNote, tx, { last, onSend: async () => { throw new Error('no room'); } })).rejects.toThrow('no room');
    expect(refusedNote.offers).toBe(0); // without a note nothing is sent
  });
  it('tells a late transaction from a clock that is wrong', async () => {
    const late = { status: 'ERROR', errorResult: { result: { type: 'txTooLate' }, toXDR: () => 'xdr' } };
    const s = ledger({ status: () => late });
    await expect(sendAndWait(s, tx, { last })).rejects.toThrow('clock');
    s.now = last + 1;
    await expect(sendAndWait(s, tx, { last })).rejects.toThrow(NotTakenError);
  });
  it('can be looked up later, except by a node that no longer remembers', async () => {
    const at = (r) => ({ getTransaction: async () => r });
    expect(await lookUp(at({ status: 'NOT_FOUND', latestLedger: last, oldestLedger: 1 }), { hash, last })).toEqual({ status: 'OPEN' });
    expect(await lookUp(at({ status: 'NOT_FOUND', latestLedger: last + 1, oldestLedger: 1 }), { hash, last })).toEqual({ status: 'NEVER' });
    expect(await lookUp(at({ status: 'NOT_FOUND', latestLedger: 9_000, oldestLedger: last - 2 }), { hash, last })).toEqual({ status: 'FORGOTTEN' });
    expect(await lookUp(at({ status: 'NOT_FOUND', latestLedgerCloseTime: 1_000, oldestLedgerCloseTime: 1 }), { hash, until: 999 })).toEqual({ status: 'NEVER' });
    expect((await lookUp(at({ status: 'FAILED' }), { hash, last })).status).toBe('FAILED');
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
    return Object.assign(n, { getLedgerEntries: next, simulateTransaction: next, sendTransaction: next, getTransaction: next, getEvents: next });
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
    const sender = resilient([{ getTransaction: async () => ({ status: 'SUCCESS', ledger: 105, latestLedger: 105 }) }], 4, { ledgers });
    await sender.getTransaction('hash');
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

describe('an answer from before our last transaction', () => {
  const node = (latestLedger, balance) => ({ asked: 0, async getLedgerEntries() { return this.asked++, { latestLedger, balance }; }, getTransaction: async () => ({ status: 'SUCCESS', ledger: 105, latestLedger: 105 }) });
  it('is asked again elsewhere, also for what gets signed', async () => {
    const [late, good] = [node(104, 'before'), node(105, 'after')];
    const server = resilient([late, good], 4, { ledgers: { newest: 0, ours: 0 } });
    expect(await server.getLedgerEntries()).toMatchObject({ balance: 'before' }); // nothing of ours yet: every answer counts
    await server.getTransaction('ab');
    expect(await server.getLedgerEntries()).toMatchObject({ balance: 'after' });
    expect(late.asked).toBe(2);
  });
  it('counts from a failed transaction on too, whose sequence number is used up as well', async () => {
    const ledgers = { newest: 0, ours: 0 };
    await resilient([{ getTransaction: async () => ({ status: 'NOT_FOUND', latestLedger: 104 }) }], 4, { ledgers }).getTransaction('ab');
    expect(ledgers.ours).toBe(0);
    await resilient([{ getTransaction: async () => ({ status: 'FAILED', ledger: 105, latestLedger: 106 }) }], 4, { ledgers }).getTransaction('ab');
    expect(ledgers.ours).toBe(105);
  });
  it('is better than none when every node is behind', async () => {
    const late = node(104, 'before');
    const server = resilient([late], 4, { ledgers: { newest: 0, ours: 0 } });
    await server.getTransaction('ab');
    vi.useFakeTimers();
    try {
      const got = server.getLedgerEntries();
      await vi.runAllTimersAsync();
      expect(await got).toMatchObject({ balance: 'before' });
      expect(late.asked).toBe(4);
    } finally {
      vi.useRealTimers();
    }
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
