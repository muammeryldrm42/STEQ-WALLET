import { describe, expect, it } from 'vitest';
import { Address, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { approvalEvents, findApprovals, openPermissions, revokeCall, untilText } from './approvals.mjs';

const call = (contract, fn, args, subs = []) => ({ contract, fn, args, subs });

describe('spending permissions in a site request', () => {
  it('finds a token allowance and a hidden one inside another call', () => {
    const plain = call('CUSDC', 'approve', ['CVAULT', 'CSPENDER', 50_000_000n, 900]);
    expect(findApprovals([plain])).toMatchObject([{ kind: 'token', contract: 'CUSDC', spender: 'CSPENDER', amount: 50_000_000n, unlimited: false, revoke: false }]);
    expect(findApprovals([call('CGAME', 'claim_reward', ['CVAULT'], [plain])])).toHaveLength(1);
  });
  it('marks unlimited amounts, and amounts of 0 as taking the permission back', () => {
    expect(findApprovals([call('CUSDC', 'approve', ['CVAULT', 'CS', 2n ** 127n - 1n, 900])])[0].unlimited).toBe(true);
    expect(findApprovals([call('CUSDC', 'approve', ['CVAULT', 'CS', 0n, 0])])[0].revoke).toBe(true);
  });
  it('tells one NFT from a whole collection', () => {
    expect(findApprovals([call('CNFT', 'approve', ['CVAULT', 'CS', 7, 900])])[0]).toMatchObject({ kind: 'nft', tokenId: 7 });
    expect(findApprovals([call('CNFT', 'approve_for_all', ['CVAULT', 'CS', 900])])[0].kind).toBe('nftAll');
  });
  it('leaves ordinary calls alone', () => {
    expect(findApprovals([call('CXLM', 'transfer', ['CVAULT', 'CS', 1n]), call('CNFT', 'mint', ['CVAULT'])])).toEqual([]);
  });
  it('says how long a permission lasts', () => {
    expect([untilText(1000, 1000), untilText(1720, 1000), untilText(18_280, 1000), untilText(519_400, 1000)]).toEqual(['already expired', 'about 60 minutes', 'about 24 hours', 'about 30 days']);
  });
});

describe('permissions that were given', () => {
  const contract = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
  const [vault, usdc, cats, shop] = [1, 2, 3, 4].map(contract);
  const addr = (a) => Address.fromString(a).toScVal();
  const [word, u32, i128] = [(w) => xdr.ScVal.scvSymbol(w), (n) => xdr.ScVal.scvU32(n), (n) => nativeToScVal(BigInt(n), { type: 'i128' })];
  const map = (o) => xdr.ScVal.scvMap(Object.entries(o).map(([k, v]) => new xdr.ScMapEntry({ key: word(k), val: v })));
  const node = (...events) => ({
    getEvents: async () => ({ events: events.map(([ledger, id, topic, value]) => ({ ledger, contractId: id, topic, value, txHash: `h${ledger}`, ledgerClosedAt: '2026-12-22T10:00:00Z' })) }),
  });
  const read = async (...events) => (await approvalEvents(node(...events), vault, { startLedger: 1, endLedger: 500 })).found;

  it('reads them from tokens and NFTs, in both ways contracts write them', async () => {
    const found = await read(
      [10, usdc, [word('approve'), addr(vault), addr(shop), nativeToScVal('USDC:G')], xdr.ScVal.scvVec([i128(500), u32(900)])],
      [11, cats, [word('approve'), addr(vault), u32(7)], map({ approved: addr(shop), live_until_ledger: u32(901) })],
      [12, cats, [word('approve_for_all'), addr(vault)], map({ live_until_ledger: u32(902), operator: addr(shop) })],
    );
    expect(found).toMatchObject([
      { kind: 'token', contract: usdc, spender: shop, amount: 500n, until: 900 },
      { kind: 'nft', contract: cats, spender: shop, tokenId: 7, until: 901 },
      { kind: 'nftAll', contract: cats, spender: shop, until: 902 },
    ]);
  });
  it('keeps only what is still open', () => {
    const p = { kind: 'token', contract: usdc, spender: shop };
    expect(openPermissions([{ ...p, amount: 5n, until: 900 }], 100)).toHaveLength(1);
    expect(openPermissions([{ ...p, amount: 5n, until: 900 }], 901)).toHaveLength(0); // ran out
    expect(openPermissions([{ ...p, amount: 5n, until: 900 }, { ...p, amount: 0n, until: 900 }], 100)).toHaveLength(0); // taken back
    const nft = { kind: 'nftAll', contract: cats, spender: shop };
    expect(openPermissions([{ ...nft, until: 900 }, { ...nft, until: 0 }], 100)).toHaveLength(0);
    // the site is only known from this browser; an event about the same permission does not erase it
    expect(openPermissions([{ ...p, amount: 5n, until: 900, origin: 'https://dex.example' }, { ...p, amount: 9n, until: 950 }], 100)).toMatchObject([{ amount: 9n, until: 950, origin: 'https://dex.example' }]);
  });
  it('takes each kind back with a call that findApprovals reads as a revocation', () => {
    for (const p of [
      { kind: 'token', contract: usdc, spender: shop },
      { kind: 'nft', contract: cats, spender: shop, tokenId: 7 },
      { kind: 'nftAll', contract: cats, spender: shop },
    ]) {
      const { func, expected } = revokeCall(vault, p, 100);
      const call = func.invokeContract;
      const args = call.args.map((x) => scValToNative(x));
      expect(args.map(String)).toEqual(expected.args.map(String));
      expect(findApprovals([{ contract: p.contract, fn: call.functionName.toString(), args }])).toMatchObject([{ kind: p.kind, spender: shop, revoke: true }]);
    }
  });
});
