import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { nativeToScVal, Networks, StrKey } from '@stellar/stellar-sdk';
import { expect, it } from 'vitest';
import { deriveVaultKeys, DIRECTORY_CONTEXT, directoryMessage, signDirectoryEntry, SIGNING_CONTEXT } from './steq-core.mjs';
import { findVaultsByKey, vaultToOpen } from './wallet.mjs';

const at = (b) => StrKey.encodeContract(new Uint8Array(32).fill(b));
const key = deriveVaultKeys(new Uint8Array(64).fill(7));

it('a directory entry is signed for one network, one directory, one vault and nothing else', () => {
  const m = directoryMessage(Networks.TESTNET, at(1), at(2));
  const sig = signDirectoryEntry(Networks.TESTNET, at(1), at(2), key.secretKey);
  const ok = (msg, context) => ml_dsa87.verify(sig, msg, key.publicKey, { context });
  expect(ok(m, DIRECTORY_CONTEXT)).toBe(true);
  expect(ok(m, SIGNING_CONTEXT)).toBe(false);
  for (const other of [directoryMessage(Networks.PUBLIC, at(1), at(2)), directoryMessage(Networks.TESTNET, at(3), at(2)), directoryMessage(Networks.TESTNET, at(1), at(3))]) expect(ok(other, DIRECTORY_CONTEXT)).toBe(false);
});

it('a node that does not answer is not taken for an empty directory', async () => {
  const find = (...answers) => findVaultsByKey({ simulateTransaction: async () => answers.shift() }, { name: 'testnet', passphrase: Networks.TESTNET }, key.publicKey);
  const says = (value, type) => ({ result: { retval: nativeToScVal(value, { type }) } });
  const trouble = { error: 'node trouble' };
  await expect(find(trouble)).rejects.toThrow('node trouble');
  await expect(find(says([at(2)], 'address'), trouble)).rejects.toThrow('could not be read'); // listed, but its key is not known now
  expect(await find(says([at(2)], 'address'), says(key.publicKey, 'bytes'))).toMatchObject({ vaults: [at(2)], replaced: [] });
  expect(await find(says([at(2)], 'address'), says(new Uint8Array(2592), 'bytes'))).toMatchObject({ vaults: [], replaced: [at(2)] }); // it has another key by now
  // a stranger can have the factory open an empty vault for a key that is on the ledger, but cannot list one under it
  const own = { vault: at(9), replaced: false };
  expect(vaultToOpen({ vault: at(2), replaced: null }, own)).toBe(at(2));
  expect(vaultToOpen({ vault: null, replaced: null }, own)).toBe(at(9)); // the vault these words were made with
  expect([vaultToOpen(null, own), vaultToOpen(null, null)]).toEqual([at(9), null]);
  // words that were replaced say so, also when somebody who has seen them listed another vault (3) under them
  expect(vaultToOpen({ vault: at(3), replaced: null }, { ...own, replaced: true })).toBe(at(9));
  for (const vault of [null, at(3)]) expect(vaultToOpen({ vault, replaced: at(2) }, null)).toBe(at(2));
});
