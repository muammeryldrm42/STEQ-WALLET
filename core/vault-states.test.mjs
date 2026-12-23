import { describe, expect, it } from 'vitest';
import { Address, Networks, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { vaultKeys } from './keys.mjs';
import { vaultAddressFor, vaultStates } from './wallet.mjs';

const cfg = { passphrase: Networks.TESTNET };
const factory = 'CBUSH3J3KWDZ3ZT54C2X3OC2T5BPK7VLN7SKGQOTLE3W2I76VJW6Z4CP';
const keys = [0, 1, 2].map((i) => vaultKeys(new Uint8Array(64).fill(7), i).publicKey);
const instance = (vault, publicKey) => ({
  val: {
    contractData: {
      contract: Address.fromString(vault).toScAddress(),
      val: { instance: { storage: [{ key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('PublicKey')]), val: nativeToScVal(publicKey, { type: 'bytes' }) }] } },
    },
  },
});

describe('what a set of words still controls', () => {
  it('works out the address the factory gives a vault', () => {
    expect(vaultAddressFor(cfg, factory, keys[0])).toBe('CBCHGL2LGGBXYNMIDF4XB3G5O4T2Y6DKT63JYNY4L266EI3X3BZBIYFW'); // what the factory on testnet answers for this key
    expect(new Set([...keys.map((k) => vaultAddressFor(cfg, factory, k)), vaultAddressFor({ passphrase: Networks.PUBLIC }, factory, keys[0])]).size).toBe(4);
  });
  it('tells a vault that still obeys its first key from one that moved to other words and from none', async () => {
    const asked = [];
    const server = {
      getLedgerEntries: async (...k) => {
        asked.push(k.length);
        return { entries: [instance(vaultAddressFor(cfg, factory, keys[0]), keys[2]), instance(vaultAddressFor(cfg, factory, keys[1]), keys[1])] };
      },
    };
    expect(await vaultStates(server, cfg, factory, keys)).toEqual([
      { vault: vaultAddressFor(cfg, factory, keys[0]), state: 'moved' },
      { vault: vaultAddressFor(cfg, factory, keys[1]), state: 'ours' },
      { vault: vaultAddressFor(cfg, factory, keys[2]), state: 'none' },
    ]);
    expect(asked).toEqual([3]); // one question for all of them
  });
  it('fails when nobody answers, instead of calling the words free', async () => {
    const server = { getLedgerEntries: async () => { throw new Error('offline'); } };
    await expect(vaultStates(server, cfg, factory, keys)).rejects.toThrow('offline');
  });
});
