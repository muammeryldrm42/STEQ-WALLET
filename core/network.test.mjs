import { describe, expect, it } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';
import { errorText, isMissing, resilient } from './network.mjs';
import { accountXlm, spendableXlm } from './wallet.mjs';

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
