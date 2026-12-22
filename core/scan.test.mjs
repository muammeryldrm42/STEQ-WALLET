import { describe, expect, it } from 'vitest';
import { Address, Asset, Keypair, Networks, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { discoverNfts, incomingTransfers, scanEvents } from './wallet.mjs';

const cfg = { name: 'testnet', passphrase: Networks.TESTNET };
const contract = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
const [vault, other, foo, plain, nft] = [1, 2, 3, 4, 5].map(contract);
const courier = Keypair.random().publicKey();
const friend = Keypair.random().publicKey();
const xlm = Asset.native().contractId(cfg.passphrase);
const addr = (a) => Address.fromString(a).toScVal();
const word = (w) => xdr.ScVal.scvSymbol(w);
const i128 = (n) => nativeToScVal(n, { type: 'i128' });
const event = (ledger, id, from, to, value, asset) => ({
  ledger,
  txHash: `h${ledger}`,
  ledgerClosedAt: '2026-12-22T10:00:00Z',
  contractId: id,
  topic: [word('transfer'), addr(from), addr(to), ...(asset ? [nativeToScVal(asset)] : [])],
  value,
});
/** A node that holds `events`, refuses the ranges in `tired`, and remembers what it was asked. */
function node(events, tired = () => false) {
  const asked = [];
  return {
    asked,
    getEvents: async ({ startLedger, endLedger }) => {
      asked.push([startLedger, endLedger]);
      if (tired(startLedger)) throw new Error('request exceeded processing limit threshold');
      return { events: events.filter((e) => e.ledger >= startLedger && e.ledger < endLedger) };
    },
    getTransaction: async () => ({}),
  };
}
const day = { startLedger: 1, endLedger: 9000 };

describe('reading transfers from the network', () => {
  it('reads every token, listed or not', async () => {
    const s = node([
      event(10, xlm, friend, vault, i128(15_000_000n), 'native'),
      event(20, foo, friend, vault, i128(2_500_000_000n), `FOO:${friend}`),
      event(30, plain, other, courier, xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: word('amount'), val: i128(7n) })])),
    ]);
    const { items, lastLedger, complete } = await incomingTransfers(s, cfg, [vault, courier], day);
    expect([lastLedger, complete]).toEqual([9000, true]);
    const byHash = Object.fromEntries(items.map((i) => [i.hash, i]));
    expect(byHash.h10).toMatchObject({ code: 'XLM', amount: '1.5', to: vault });
    expect(byHash.h20).toMatchObject({ contract: foo, units: '2500000000', asset: `FOO:${friend}`, to: vault });
    expect(byHash.h30).toMatchObject({ contract: plain, units: '7', asset: null, to: courier });
  });
  it('leaves out moves between our own addresses, NFTs and empty transfers', async () => {
    const s = node([
      event(10, xlm, courier, vault, i128(5n), 'native'),
      event(11, nft, friend, vault, xdr.ScVal.scvU32(3)),
      event(12, foo, friend, vault, i128(0n)),
    ]);
    expect((await incomingTransfers(s, cfg, [vault, courier], day)).items).toEqual([]);
  });
  it('keeps what it has when the nodes give up, and says where to go on', async () => {
    const s = node([event(10, xlm, friend, vault, i128(1n), 'native'), event(8500, xlm, friend, vault, i128(1n), 'native')], (from) => from === 4001);
    const { events, lastLedger, complete } = await scanEvents(s, [], day);
    expect(events.map((e) => e.ledger)).toEqual([10]);
    expect([lastLedger, complete]).toEqual([4000, false]);
    await expect(scanEvents(node([], () => true), [], day)).rejects.toThrow('processing limit');
  });
  it('stops paging where the piece ends, although a cursor would go on', async () => {
    const pages = [];
    const busy = {
      // 1000 events a page, four of them per ledger; only the first question knows where to stop
      getEvents: async ({ startLedger, cursor }) => {
        const from = cursor ? Number(cursor) : startLedger;
        pages.push(from);
        return { events: Array.from({ length: 1000 }, (_, i) => event(from + Math.floor(i / 4), xlm, friend, vault, i128(1n), 'native')), cursor: String(from + 250) };
      },
    };
    const { events, complete } = await scanEvents(busy, [], { startLedger: 1, endLedger: 600 });
    expect([pages, events.length, complete]).toEqual([[1, 251, 501], 2400, true]);
  });
  it('finds NFTs from both kinds of contracts', async () => {
    const map = xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: word('token_id'), val: xdr.ScVal.scvU32(326) })]);
    const s = node([event(10, nft, friend, vault, xdr.ScVal.scvU32(3)), event(20, other, friend, vault, map), event(30, foo, friend, vault, i128(9n))]);
    expect((await discoverNfts(s, cfg, vault, day)).found).toEqual({ [nft]: [3], [other]: [326] });
  });
});
