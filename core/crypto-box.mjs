// Password encryption for the seed phrase.
//
// Key: Argon2id (memory hard) over the password with a random 16-byte salt.
// Cipher: AES-256-GCM (Web Crypto) with a random 12-byte nonce.
// Parameters follow the OWASP recommendation for Argon2id (19 MiB, t=2, p=1)
// and are stored with the ciphertext so they can be raised later.
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { utf8ToBytes, bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export const KDF_PARAMS = { t: 2, m: 19456, p: 1 };
export const MIN_PASSWORD_LENGTH = 10;

const subtle = globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

async function deriveKey(password, salt, params) {
  const raw = await argon2idAsync(utf8ToBytes(password.normalize('NFKC')), salt, { ...params, dkLen: 32 });
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Encrypts `plaintext` (string) with `password`. Returns a JSON-safe box. */
export async function seal(plaintext, password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const salt = random(16);
  const iv = random(12);
  const key = await deriveKey(password, salt, KDF_PARAMS);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8ToBytes(plaintext)));
  return { v: 1, kdf: 'argon2id', params: KDF_PARAMS, salt: bytesToHex(salt), iv: bytesToHex(iv), ct: bytesToHex(ct) };
}

/** Decrypts a box. Throws "wrong password" on any authentication failure. */
export async function open(box, password) {
  if (box?.v !== 1 || box.kdf !== 'argon2id') throw new Error('unsupported key store');
  const key = await deriveKey(password, hexToBytes(box.salt), box.params);
  try {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: hexToBytes(box.iv) }, key, hexToBytes(box.ct));
    return new TextDecoder().decode(pt);
  } catch {
    throw new Error('wrong password');
  }
}
