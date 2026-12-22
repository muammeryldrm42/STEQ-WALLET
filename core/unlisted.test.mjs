import { describe, expect, it } from 'vitest';
import { Asset, Keypair, Networks, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { cleanLabel, otherBalances, tokenContract, tokenInfo } from './unlisted.mjs';

const cfg = { name: 'testnet', passphrase: Networks.TESTNET };
const issuer = Keypair.random().publicKey();
const foo = new Asset('FOO', issuer);
const fooContract = foo.contractId(cfg.passphrase);
const stranger = StrKey.encodeContract(Buffer.alloc(32, 9));
/** A node where one contract answers with `says`: { symbol: value, ... }; anything else fails like a missing function. */
const node = (says) => ({
  simulateTransaction: async (tx) => {
    const fn = tx.operations[0].func.invokeContract.functionName.toString();
    return fn in says ? { result: { retval: says[fn] } } : { error: 'no such function' };
  },
  getLedgerEntries: async () => ({ entries: [] }),
});
const text = (s) => nativeToScVal(s, { type: 'string' });
const u32 = (n) => xdr.ScVal.scvU32(n);

describe('tokens STEQ does not list', () => {
  it('reads a classic asset by its contract', async () => {
    const t = await tokenInfo(node({ symbol: text('FOO'), decimals: u32(7), name: text(`FOO:${issuer}`) }), cfg, fooContract);
    expect(t).toEqual({ contract: fooContract, code: 'FOO', name: 'FOO', decimals: 7, issuer });
  });
  it('does not believe a contract that claims an issuer', async () => {
    const t = await tokenInfo(node({ symbol: text('FOO'), decimals: u32(7), name: text(`FOO:${issuer}`) }), cfg, stranger);
    expect(t.issuer).toBe(null);
  });
  it('is not fooled by contracts that are no tokens', async () => {
    expect(await tokenInfo(node({}), cfg, stranger)).toBe(null);
    expect(await tokenInfo(node({ symbol: text('CATS'), name: text('Cats') }), cfg, stranger)).toBe(null); // an NFT collection has no decimals
    expect(await tokenInfo(node({ symbol: text('X'), decimals: u32(4_000_000) }), cfg, stranger)).toBe(null);
  });
  it('says when the node did not answer, instead of calling it no token', async () => {
    const down = { simulateTransaction: async () => { throw new Error('offline'); } };
    await expect(tokenInfo(down, cfg, stranger)).rejects.toThrow('offline');
  });
  it('cuts names down to plain short text', () => {
    expect(cleanLabel('  US\u202EDC\u200B\n free  money ', 32)).toBe('US DC free money');
    expect(cleanLabel('x'.repeat(99), 12)).toHaveLength(12);
    expect(cleanLabel(undefined, 12)).toBe('');
  });
  it('takes a contract, or a classic asset by code and issuer', () => {
    expect(tokenContract(cfg, ` ${stranger} `)).toBe(stranger);
    expect(tokenContract(cfg, `FOO:${issuer}`)).toBe(fooContract);
    expect(tokenContract(cfg, `FOO-${issuer}`)).toBe(fooContract);
    for (const bad of ['', 'FOO', issuer, 'FOO:GBAD', `way too long a code:${issuer}`]) expect(() => tokenContract(cfg, bad)).toThrow('token contract');
  });
  it('asks the contract for a balance it does not find in the usual place', async () => {
    expect(await otherBalances(node({ balance: nativeToScVal(42n, { type: 'i128' }) }), cfg, [stranger], issuer)).toEqual({ [stranger]: 42n });
    expect(await otherBalances(node({}), cfg, [stranger], issuer)).toEqual({ [stranger]: 0n });
    expect(await otherBalances(node({}), cfg, [], issuer)).toEqual({});
  });
});
