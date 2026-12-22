import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';
import { sha256 } from '@noble/hashes/sha2.js';
import { checkContract, contractKind, wasmExports } from './recipients.mjs';

const wasm = (name) => new Uint8Array(readFileSync(new URL(`../wasm/steq_${name}.wasm`, import.meta.url)));
let next = 1;
const address = () => StrKey.encodeContract(Buffer.alloc(32, next++));
/** A ledger with one contract on it: our own wasm by name, 'asset' for a Stellar Asset Contract, or nothing. */
const ledger = (what) => ({
  getLedgerEntries: async (key) => {
    if (!what) return { entries: [] };
    if (key.type === 'contractCode') return { entries: [{ val: { contractCode: { code: wasm(what) } } }] };
    const executable = what === 'asset' ? { type: 'contractExecutableStellarAsset' } : { type: 'contractExecutableWasm', wasmHash: sha256(wasm(what)) };
    return { entries: [{ val: { contractData: { val: { instance: { executable } } } } }] };
  },
});
const none = new Map();

describe('sending to a contract address', () => {
  it('reads what a contract can do from its code', () => {
    expect(wasmExports(wasm('vault'))).toEqual(expect.arrayContaining(['__check_auth', 'rotate_key', 'public_key']));
    expect(wasmExports(wasm('launch_token'))).toEqual(expect.arrayContaining(['transfer', 'balance', 'decimals']));
    expect(wasmExports(wasm('marketplace'))).not.toContain('__check_auth');
  });
  it('knows wallets, tokens and other contracts', async () => {
    expect(await contractKind(ledger('vault'), address())).toBe('wallet');
    expect(await contractKind(ledger('asset'), address())).toBe('token');
    expect(await contractKind(ledger('launch_token'), address())).toBe('token');
    for (const c of ['launchpad', 'marketplace', 'factory', 'directory', 'demo_nft']) expect(await contractKind(ledger(c), address())).toBe('contract');
    expect(await contractKind(ledger(null), address())).toBe('none');
  });
  it('says nothing about a vault', async () => {
    expect(await checkContract(ledger('vault'), 'mainnet', address(), none)).toBe(null);
  });
  it('stops a send to a token contract or a contract it knows', async () => {
    await expect(checkContract(ledger('asset'), 'mainnet', address(), none)).rejects.toThrow("a token's own contract");
    const pad = address();
    await expect(checkContract(ledger('launchpad'), 'mainnet', pad, new Map([[pad, 'the STEQ launchpad']]))).rejects.toThrow('this is the STEQ launchpad, not a wallet');
  });
  it('warns about any other contract, and about an address where nothing is', async () => {
    expect(await checkContract(ledger('marketplace'), 'mainnet', address(), none)).toMatch(/^Danger/);
    expect(await checkContract(ledger(null), 'testnet', address(), none)).toMatch(/no contract at this address on testnet/);
  });
});
