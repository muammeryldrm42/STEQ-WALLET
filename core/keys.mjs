// Seed phrase and key derivation.
//
// One 24-word BIP39 phrase produces:
//   - the vault key: ML-DSA-87, via HKDF-SHA256 (info "steq/ml-dsa-87/<n>")
//   - courier keys: Ed25519, SEP-0005 path m/44'/148'/<n>' (SLIP-0010),
//     so a courier can also be opened in any SEP-0005 Stellar wallet.
import { generateMnemonic as bip39Generate, validateMnemonic as bip39Validate, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { Keypair } from '@stellar/stellar-sdk';
import { deriveVaultKeys } from './steq-core.mjs';

/** New 24-word phrase (256 bits of entropy from the platform CSPRNG). */
export function generateMnemonic() {
  return bip39Generate(wordlist, 256);
}

/** Normalises user input: lower case, single spaces. */
export function normalizeMnemonic(text) {
  return text.trim().toLowerCase().split(/\s+/).join(' ');
}

export function isValidMnemonic(text) {
  return bip39Validate(normalizeMnemonic(text), wordlist);
}

/** 64-byte BIP39 seed (no passphrase). */
export function seedFromMnemonic(mnemonic) {
  const phrase = normalizeMnemonic(mnemonic);
  if (!bip39Validate(phrase, wordlist)) throw new Error('invalid seed phrase');
  return mnemonicToSeedSync(phrase);
}

const HARDENED = 0x80000000;

/** SLIP-0010 Ed25519 derivation along hardened indexes. Returns the 32-byte private seed. */
function slip10Ed25519(seed, path) {
  let I = hmac(sha512, utf8ToBytes('ed25519 seed'), seed);
  let key = I.slice(0, 32);
  let chain = I.slice(32);
  for (const index of path) {
    const data = new Uint8Array(37);
    data[0] = 0;
    data.set(key, 1);
    const i = (index | HARDENED) >>> 0;
    data[33] = (i >>> 24) & 0xff;
    data[34] = (i >>> 16) & 0xff;
    data[35] = (i >>> 8) & 0xff;
    data[36] = i & 0xff;
    I = hmac(sha512, chain, data);
    key = I.slice(0, 32);
    chain = I.slice(32);
  }
  return key;
}

/** Courier key number `index`, SEP-0005 path m/44'/148'/index'. */
export function courierKeypair(seed, index = 0) {
  return Keypair.fromRawEd25519Seed(slip10Ed25519(seed, [44, 148, index]));
}

/** Vault key pair (ML-DSA-87) number `index`. */
export function vaultKeys(seed, index = 0) {
  return deriveVaultKeys(seed, index);
}
