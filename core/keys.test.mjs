import { describe, it, expect } from 'vitest';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { generateMnemonic, isValidMnemonic, seedFromMnemonic, courierKeypair, vaultKeys, normalizeMnemonic } from './keys.mjs';
import { seal, open } from './crypto-box.mjs';
import { passwordStrength } from './password-strength.mjs';
import { SIGNING_CONTEXT } from './steq-core.mjs';

// SEP-0005 test vector 1 (https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0005.md)
const SEP5_PHRASE = 'illness spike retreat truth genius clock brain pass fit cave bargain toe';

describe('seed phrase', () => {
  it('generates valid 24-word phrases', () => {
    const m = generateMnemonic();
    expect(m.split(' ')).toHaveLength(24);
    expect(isValidMnemonic(m)).toBe(true);
  });

  it('rejects a phrase with a wrong checksum', () => {
    const words = generateMnemonic().split(' ');
    // the last word ends with the checksum: its neighbour in the list differs in the last bit only, so it is always wrong
    words[23] = wordlist[wordlist.indexOf(words[23]) ^ 1];
    expect(isValidMnemonic(words.join(' '))).toBe(false);
  });

  it('normalises spacing and case', () => {
    expect(normalizeMnemonic('  Illness   SPIKE\nretreat ')).toBe('illness spike retreat');
  });
});

describe('courier keys (SEP-0005)', () => {
  it('matches the SEP-0005 test vector', () => {
    const seed = seedFromMnemonic(SEP5_PHRASE);
    expect(courierKeypair(seed, 0).publicKey()).toBe('GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
    expect(courierKeypair(seed, 1).publicKey()).toBe('GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX');
  });
});

describe('vault keys (ML-DSA-87)', () => {
  it('are deterministic per seed and index', () => {
    const seed = seedFromMnemonic(generateMnemonic());
    const a = vaultKeys(seed, 0);
    const b = vaultKeys(seed, 0);
    const c = vaultKeys(seed, 1);
    expect(a.publicKey).toEqual(b.publicKey);
    expect(a.publicKey).not.toEqual(c.publicKey);
    expect(a.publicKey).toHaveLength(2592);
  });

  it('sign with the steq/v1 context', () => {
    const { publicKey, secretKey } = vaultKeys(seedFromMnemonic(generateMnemonic()));
    const msg = new Uint8Array(32).fill(1);
    const sig = ml_dsa87.sign(msg, secretKey, { context: SIGNING_CONTEXT });
    expect(ml_dsa87.verify(sig, msg, publicKey, { context: SIGNING_CONTEXT })).toBe(true);
    expect(ml_dsa87.verify(sig, msg, publicKey)).toBe(false);
  });
});

describe('encrypted key store', () => {
  it('round-trips with the right password', async () => {
    const box = await seal('secret words', 'correct horse battery');
    expect(await open(box, 'correct horse battery')).toBe('secret words');
  });

  it('refuses a wrong password', async () => {
    const box = await seal('secret words', 'correct horse battery');
    await expect(open(box, 'wrong horse battery')).rejects.toThrow('wrong password');
  });

  it('refuses short passwords, and the meter sees through easy ones', async () => {
    await expect(seal('x', 'short')).rejects.toThrow();
    const easy = 'Password123! P@ssw0rd2026 1234567890 qwerty12345 q1w2e3r4t5 muhammet1990 Istanbul34 Beşiktaş1903! AliCan1990! ali_can_99 01011990Ali Elizabeth1984? abcabcabcabc aaaaaaaaaaaa';
    for (const pw of easy.split(' ')) expect([pw, passwordStrength(pw)]).toEqual([pw, 1]);
    expect(['three random words', 'kalem masa bulut nehir', 'kalem masa bulut nehir deniz', 'x7k2-9qpz4!mw', 'k7Gq!2vXp9'].map(passwordStrength)).toEqual([2, 3, 4, 4, 4]);
  });

  it('detects tampering', async () => {
    const box = await seal('secret words', 'correct horse battery');
    const flipped = (parseInt(box.ct[0], 16) ^ 1).toString(16);
    await expect(open({ ...box, ct: flipped + box.ct.slice(1) }, 'correct horse battery')).rejects.toThrow('wrong password');
  });
});

describe('importing another Stellar wallet', () => {
  it('accepts a 12-word SEP-0005 phrase and lands on the same G address', () => {
    // Freighter and other SEP-0005 wallets derive account 0 at m/44'/148'/0'; the courier uses the same path.
    expect(isValidMnemonic(SEP5_PHRASE)).toBe(true);
    expect(SEP5_PHRASE.split(' ')).toHaveLength(12);
    const seed = seedFromMnemonic(SEP5_PHRASE);
    expect(courierKeypair(seed, 0).publicKey()).toBe('GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
    // the same phrase also gives a full ML-DSA-87 vault key
    expect(vaultKeys(seed, 0).publicKey).toHaveLength(2592);
  });
});
