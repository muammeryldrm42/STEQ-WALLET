// STEQ core: post-quantum vault authorization for Stellar / Soroban.
//
// Shared by the scripts and the browser extension. No secrets are stored here:
// every function receives the keys it needs and returns plain data.
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { xdr, Address, StrKey, authorizeEntry, scValToNative } from '@stellar/stellar-sdk';

/** Domain separation context. Must match SIGNING_CONTEXT in the vault contract. */
export const SIGNING_CONTEXT = utf8ToBytes('steq/v1');
/** The context of a vault directory entry. Must match REGISTER_CONTEXT in contracts/directory. */
export const DIRECTORY_CONTEXT = utf8ToBytes('steq-directory/v1');
/** ML-DSA-87 sizes (FIPS 204). */
export const PUBLIC_KEY_BYTES = 2592;
export const SIGNATURE_BYTES = 4627;
/** How long a vault signature stays valid, in ledgers (about 5 minutes). */
export const SIGNATURE_TTL_LEDGERS = 60;

/**
 * Derives the vault's ML-DSA-87 key pair from a 64-byte BIP39 seed (or any
 * high-entropy seed). Deterministic: the same seed always gives the same keys.
 * @param {Uint8Array} seed
 * @param {number} [index=0] key index, bumped when the vault key is rotated
 */
export function deriveVaultKeys(seed, index = 0) {
  if (!(seed instanceof Uint8Array) || seed.length < 32) {
    throw new Error('seed must be at least 32 bytes');
  }
  const info = utf8ToBytes(`steq/ml-dsa-87/${index}`);
  const keySeed = hkdf(sha256, seed, undefined, info, 32);
  return ml_dsa87.keygen(keySeed);
}

/** Address credentials of an entry, for every credential form the network accepts. */
function addressCredentials(credentials) {
  switch (credentials.type) {
    case 'sorobanCredentialsAddress':
      return credentials.address;
    case 'sorobanCredentialsAddressV2':
      return credentials.addressV2;
    case 'sorobanCredentialsAddressWithDelegates':
      return credentials.addressWithDelegates.addressCredentials;
    default:
      return null;
  }
}

/** The address (G... or C...) an authorization entry is for, or null for source-account entries. */
export function entryAddress(entry) {
  const creds = addressCredentials(entry.credentials);
  return creds ? Address.fromScAddress(creds.address).toString() : null;
}

/**
 * Signs one Soroban authorization entry for the vault. The SDK builds the
 * preimage exactly as the host does (network id, nonce, expiration ledger,
 * invocation tree) and hands us sha256(preimage); we sign that payload with
 * ML-DSA-87 and the `steq/v1` context, and the vault's __check_auth verifies it.
 *
 * @param {xdr.SorobanAuthorizationEntry} entry entry from simulation
 * @param {Uint8Array} secretKey ML-DSA-87 secret key
 * @param {number} validUntilLedger last ledger the signature is valid for
 * @param {string} networkPassphrase
 * @param {string} vaultAddress the vault's C... address
 * @returns {Promise<xdr.SorobanAuthorizationEntry>} a signed copy
 */
export async function signVaultAuthEntry(entry, secretKey, validUntilLedger, networkPassphrase, vaultAddress) {
  return authorizeEntry(
    entry,
    async (_preimage, payload) => {
      if (payload.length !== 32) throw new Error('unexpected payload length');
      const signature = ml_dsa87.sign(payload, secretKey, { context: SIGNING_CONTEXT });
      if (signature.length !== SIGNATURE_BYTES) throw new Error(`unexpected signature length ${signature.length}`);
      return { signatureScVal: xdr.ScVal.scvBytes(signature), address: vaultAddress };
    },
    validUntilLedger,
    networkPassphrase,
    vaultAddress,
  );
}

/**
 * Signs every entry that belongs to `vaultAddress` and leaves the others.
 * @param {xdr.SorobanAuthorizationEntry[]} entries
 */
export async function signVaultEntries(entries, vaultAddress, secretKey, validUntilLedger, networkPassphrase) {
  if (!StrKey.isValidContract(vaultAddress)) throw new Error('vault address must be a C... address');
  const out = [];
  for (const e of entries) {
    out.push(
      entryAddress(e) === vaultAddress
        ? await signVaultAuthEntry(e, secretKey, validUntilLedger, networkPassphrase, vaultAddress)
        : e,
    );
  }
  return out;
}

/**
 * Decodes an authorized invocation tree into plain objects, straight from the
 * XDR the vault is about to sign: { contract, fn, args (native values), subs }.
 */
export function decodeInvocation(invocation) {
  const fn = invocation.function;
  const subs = invocation.subInvocations.map(decodeInvocation);
  if (fn.type === 'sorobanAuthorizedFunctionTypeContractFn') {
    const call = fn.contractFn;
    return {
      contract: Address.fromScAddress(call.contractAddress).toString(),
      fn: call.functionName.toString(),
      args: call.args.map((a) => {
        try {
          return scValToNative(a);
        } catch {
          return '(unreadable)';
        }
      }),
      subs,
    };
  }
  return { contract: null, fn: 'create contract', args: [], subs };
}

/**
 * Human-readable lines describing what an authorization allows, for the
 * "what you see is what you sign" confirmation screen.
 */
export function describeInvocation(invocation, depth = 0) {
  const d = decodeInvocation(invocation);
  const pad = '  '.repeat(depth);
  const args = d.args.map((a) => (typeof a === 'bigint' ? a.toString() : typeof a === 'string' ? a : JSON.stringify(a)));
  const lines = [`${pad}${d.contract ?? ''}${d.contract ? '.' : ''}${d.fn}(${args.join(', ')})`];
  for (const sub of invocation.subInvocations) lines.push(...describeInvocation(sub, depth + 1));
  return lines;
}

// ---------- dApp signing (SEP-43) ----------

const SEP53_PREFIX = utf8ToBytes('Stellar Signed Message:\n');

/**
 * Signs a SEP-53 message with the vault's ML-DSA-87 key:
 * signature over sha256("Stellar Signed Message:\n" || message), context "steq/v1".
 * Anyone can check it against the key returned by the vault's public_key().
 */
export function signVaultMessage(message, secretKey) {
  const bytes = typeof message === 'string' ? utf8ToBytes(message) : message;
  const buf = new Uint8Array(SEP53_PREFIX.length + bytes.length);
  buf.set(SEP53_PREFIX, 0);
  buf.set(bytes, SEP53_PREFIX.length);
  return ml_dsa87.sign(sha256(buf), secretKey, { context: SIGNING_CONTEXT });
}

/**
 * What a key signs to be listed with `vault` in the vault directory:
 * sha256(network id || directory || vault), both addresses as XDR. Worked out here
 * rather than asked from a node, so nobody else decides what the key signs.
 */
export function directoryMessage(networkPassphrase, directory, vault) {
  const part = (address) => new Uint8Array(Address.fromString(address).toScVal().toXdr());
  return sha256(new Uint8Array([...sha256(utf8ToBytes(networkPassphrase)), ...part(directory), ...part(vault)]));
}

/** The signature a vault directory entry needs from the key it is filed under. */
export function signDirectoryEntry(networkPassphrase, directory, vault, secretKey) {
  return ml_dsa87.sign(directoryMessage(networkPassphrase, directory, vault), secretKey, { context: DIRECTORY_CONTEXT });
}

/**
 * True when the decoded authorization trees are exactly the expected ones: same
 * contracts, functions and arguments, and no extra calls at any depth. A sub-call
 * marked `optional` may be missing (some NFT contracts ask the owner to authorize
 * a transfer, others do not). Used where STEQ itself builds the call, so a
 * malicious contract reached during simulation (for example a fake NFT) cannot
 * slip an extra transfer out of the vault into what gets signed.
 */
export function matchesExpectedCalls(actual, expected) {
  const same = (a, e) =>
    a.contract === e.contract &&
    a.fn === e.fn &&
    a.args.length === e.args.length &&
    a.args.every((x, i) => String(x) === String(e.args[i])) &&
    subsMatch(a.subs, e.subs ?? []);
  const subsMatch = (subs, exp) => {
    let j = 0;
    for (const e of exp) {
      if (j < subs.length && same(subs[j], e)) j++;
      else if (!e.optional) return false;
    }
    return j === subs.length;
  };
  return actual.length === expected.length && actual.every((a, i) => same(a, expected[i]));
}

/** Verifies a signature made by signVaultMessage. */
export function verifyVaultMessage(message, signature, publicKey) {
  const bytes = typeof message === 'string' ? utf8ToBytes(message) : message;
  const buf = new Uint8Array(SEP53_PREFIX.length + bytes.length);
  buf.set(SEP53_PREFIX, 0);
  buf.set(bytes, SEP53_PREFIX.length);
  return ml_dsa87.verify(signature, sha256(buf), publicKey, { context: SIGNING_CONTEXT });
}

/**
 * Signs a Soroban authorization preimage (HashIdPreimage, envelope type
 * SorobanAuthorization) for the vault: ML-DSA-87 over sha256(preimage XDR).
 * Returns the raw 4627-byte signature; it goes into the entry's credentials
 * as scvBytes, exactly like the wallet's own entries.
 */
export function signVaultPreimage(preimage, secretKey, networkPassphrase, vaultAddress) {
  const body = preimageBody(preimage);
  if (!body) throw new Error('not a Soroban authorization preimage');
  if (!isForNetwork(body, networkPassphrase)) throw new Error('this authorization is for another network');
  if (body.address && Address.fromScAddress(body.address).toString() !== vaultAddress) {
    throw new Error('this authorization is for another address');
  }
  const signature = ml_dsa87.sign(sha256(preimage.toXdr()), secretKey, { context: SIGNING_CONTEXT });
  if (signature.length !== SIGNATURE_BYTES) throw new Error(`unexpected signature length ${signature.length}`);
  return signature;
}

/** Is this authorization (a preimage body) for the network with this passphrase? */
export function isForNetwork(body, networkPassphrase) {
  const networkId = body.networkId instanceof Uint8Array ? body.networkId : body.networkId.toXdr();
  const expectedId = sha256(utf8ToBytes(networkPassphrase));
  return networkId.length === expectedId.length && networkId.every((b, i) => b === expectedId[i]);
}

/** The authorization part of a HashIdPreimage (legacy or address-bound), or null. */
export function preimageBody(preimage) {
  switch (preimage.type) {
    case 'envelopeTypeSorobanAuthorization':
      return preimage.sorobanAuthorization;
    case 'envelopeTypeSorobanAuthorizationWithAddress':
      return preimage.sorobanAuthorizationWithAddress;
    default:
      return null;
  }
}
