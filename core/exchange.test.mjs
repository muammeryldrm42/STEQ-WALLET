import { describe, expect, it, vi } from 'vitest';
import { Account, Asset, Keypair, MuxedAccount, Networks, StrKey } from '@stellar/stellar-sdk';
import { ForgottenError, isMemoId, looksLikeService, memoRequired, payWithMemo, readMemo, readRecipient, RefusedError, settled } from './exchange.mjs';

const cfg = { name: 'testnet', passphrase: Networks.TESTNET };
const courier = Keypair.random();
const shop = Keypair.random().publicKey();
const pay = { to: shop, asset: Asset.native(), amount: '5', memo: { type: 'text', value: '1763579285836133015' } };

describe('memos', () => {
  it('sends what the exchange shows, letter for letter', () => {
    expect(readMemo(' 0123 ')).toEqual({ type: 'text', value: '0123' });
    expect(readMemo('')).toBe(null);
    expect(() => readMemo('ğ'.repeat(15))).toThrow('28');
  });
  it('offers a number only when nothing is lost by it', () => {
    expect(isMemoId('18446744073709551615')).toBe(true);
    expect(isMemoId('18446744073709551616')).toBe(false);
    expect(isMemoId('0123')).toBe(false);
    expect(() => readMemo('0123', 'id')).toThrow('Text');
  });
});

describe('recipients', () => {
  it('knows accounts, contracts and M addresses', () => {
    const muxed = new MuxedAccount(new Account(shop, '0'), '42').accountId();
    expect(readRecipient(muxed)).toEqual({ kind: 'muxed', base: shop });
    expect(readRecipient(shop).kind).toBe('account');
    expect(readRecipient(StrKey.encodeContract(Buffer.alloc(32, 7))).kind).toBe('contract');
    expect(readRecipient('hello')).toBe(null);
  });
  it('reads the memo flag an account can put on the ledger', async () => {
    const node = (bytes) => ({ getLedgerEntries: async () => ({ entries: bytes ? [{ val: { data: { dataValue: { value: new Uint8Array(Buffer.from(bytes)) } } } }] : [] }) });
    expect(await memoRequired(node('1'), shop)).toBe(true);
    expect(await memoRequired(node('0'), shop)).toBe(false);
    expect(await memoRequired(node(null), shop)).toBe(false);
  });
});

describe('addresses that expect a memo', () => {
  const got = (memo, over = {}) => ({ type: 'payment', to: shop, from: 'GOTHER', amount: '20', asset_type: 'native', transaction: memo ? { memo_type: 'text', memo } : { memo_type: 'none' }, ...over });
  const none = new Set();
  it('sees an exchange: many payments, each with its own memo', () => {
    expect(looksLikeService([got('400761528'), got('402518904'), got('380354708'), got(null)], shop, none)).toBe(true);
    expect(looksLikeService([got(null, { to_muxed_id: '100001' }), got('400761528'), got('402518904')], shop, none)).toBe(true);
  });
  it('leaves a personal wallet alone', () => {
    expect(looksLikeService([got(null), got(null), got('thanks'), got(null)], shop, none)).toBe(false);
    expect(looksLikeService([got('400761528'), got('400761528'), got('400761528')], shop, none)).toBe(false); // one person's own memo
    expect(looksLikeService([], shop, none)).toBe(false);
  });
  it('ignores spam tokens and dust, which come with memos too', () => {
    const spam = ['Claim1', 'Claim2', 'Claim3'].map((m) => got(m, { asset_type: 'credit_alphanum12', asset_code: 'GoogleNet', asset_issuer: 'GSPAM' }));
    const dust = ['Visit1', 'Visit2', 'Visit3'].map((m) => got(m, { amount: '0.0000001' }));
    expect(looksLikeService([...spam, ...dust], shop, none)).toBe(false);
  });
});

/** A node that takes payments and answers `outcome(hash)` when asked about one. */
function node(outcome) {
  const s = { ledger: 100, sent: [] };
  s.getLatestLedger = async () => ({ sequence: s.ledger });
  s.getAccount = async (a) => new Account(a, String(10 + s.sent.length));
  s.sendTransaction = async (tx) => (s.sent.push(tx), { status: 'PENDING' });
  s.getTransaction = async (hash) => ((s.ledger += 5), { latestLedger: s.ledger, ...outcome(hash, s) });
  return s;
}
const fast = async (run) => {
  vi.useFakeTimers();
  try {
    const p = run().then(
      (v) => ({ v }),
      (e) => ({ e }),
    );
    await vi.runAllTimersAsync();
    const r = await p;
    if (r.e) throw r.e;
    return r.v;
  } finally {
    vi.useRealTimers();
  }
};

describe('paying with a memo', () => {
  it('is one ordinary payment that carries the memo', async () => {
    const s = node(() => ({ status: 'SUCCESS' }));
    const hash = await fast(() => payWithMemo(s, cfg, courier, pay));
    expect(s.sent).toHaveLength(1);
    const [tx] = s.sent;
    expect(Buffer.from(tx.hash()).toString('hex')).toBe(hash);
    expect(tx.memo.type).toBe('text');
    expect(Buffer.from(tx.memo.value).toString()).toBe('1763579285836133015');
    expect(tx.operations).toHaveLength(1);
    expect(tx.operations[0]).toMatchObject({ type: 'payment', destination: shop, amount: '5.0000000' });
  });
  it('waits when the first one is lost, and pays again only after it can no longer go through', async () => {
    const s = node((hash, n) => (n.sent.length > 1 ? { status: 'SUCCESS' } : { status: 'NOT_FOUND' }));
    await fast(() => payWithMemo(s, cfg, courier, pay));
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1].ledgerBounds.maxLedger).toBeGreaterThan(s.sent[0].ledgerBounds.maxLedger);
  });
  it('can tell later what became of a payment', async () => {
    const tried = { hash: 'ab', last: 90 };
    const old = (r) => node(() => ({ oldestLedger: 1, ...r }));
    expect(await fast(() => settled(old({ status: 'SUCCESS' }), tried))).toBe('ab');
    expect(await fast(() => settled(old({ status: 'NOT_FOUND' }), tried))).toBe(null);
    await expect(fast(() => settled(old({ status: 'FAILED' }), tried))).rejects.toThrow(RefusedError);
    // a node that has forgotten the ledgers of that time must not be taken for a no
    await expect(fast(() => settled(old({ status: 'NOT_FOUND', oldestLedger: 95 }), tried))).rejects.toThrow(ForgottenError);
  });
  it('says so when it cannot know', async () => {
    const s = node(() => ({ status: 'NOT_FOUND' }));
    s.getTransaction = async () => {
      throw new Error('offline');
    };
    await expect(fast(() => payWithMemo(s, cfg, courier, pay))).rejects.toThrow('not known yet');
    expect(new Set(s.sent).size).toBe(1); // the same payment, however often it was offered
  });
  it('waits for a node that is still behind the vault transaction', async () => {
    const s = node(() => ({ status: 'SUCCESS' }));
    s.getLatestLedger = async () => ({ sequence: ++s.ledger });
    await fast(() => payWithMemo(s, cfg, courier, { ...pay, after: 105 }));
    expect(s.sent[0].ledgerBounds.maxLedger).toBe(105 + 12);
  });
  it('gives the reason when the network refuses it', async () => {
    const s = node(() => ({ status: 'FAILED', resultXdr: { result: { results: [{ tr: { paymentResult: { type: 'paymentNoDestination' } } }] } } }));
    await expect(fast(() => payWithMemo(s, cfg, courier, pay))).rejects.toThrow('no account at this address');
  });
});
