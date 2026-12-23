// How a website's request is put into words for the approval window.
//
// Everything in it was written by the site: names, texts and numbers inside a call can be chosen to look like
// something STEQ says. So text from a site never starts a new line, is shown in quotes, has its invisible
// characters spelled out and is cut when it is long, and what can leave the vault is worked out from the calls
// and shown on its own, above them.
import { StrKey } from '@stellar/stellar-sdk';

/** Characters that draw nothing or change how others are drawn: controls, line breaks, right-to-left marks... The two joiners that scripts and emoji need stay. */
const HIDDEN = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const NAMED = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };
const spell = (c) => NAMED[c] ?? `\\u{${c.codePointAt(0).toString(16)}}`;

/** Longest text of a site that is shown in full, and longest list or map. */
const MAX_TEXT = 160;
const MAX_VALUE = 1000;

/** `text` on one line, with nothing invisible left in it. */
export function oneLine(text) {
  return String(text).replace(HIDDEN, spell);
}

/** A message to sign: its line breaks and tabs stay, everything else that cannot be seen is spelled out. */
export function showMessage(text) {
  return String(text).replace(/\r\n/g, '\n').replace(HIDDEN, (c) => (c === '\n' || c === '\t' ? c : spell(c)));
}

function cut(shown, max) {
  const chars = [...shown];
  return chars.length > max ? `${chars.slice(0, max).join('')}… (+${chars.length - max} more characters)` : shown;
}

const isAddress = (s) => StrKey.isValidContract(s) || StrKey.isValidEd25519PublicKey(s) || StrKey.isValidMed25519PublicKey(s);

/** Words, as opposed to an address or a plain symbol such as USDC. */
const isProse = (v) => typeof v === 'string' && !/^\w{0,32}$/.test(v) && !isAddress(v);

/** One argument of a contract call, as decoded by the SDK. */
export function showArg(v) {
  if (v === '') return '""';
  if (typeof v === 'string') return isProse(v) ? `"${cut(oneLine(v).replaceAll('"', '\\"'), MAX_TEXT)}"` : v;
  if (v === null || typeof v !== 'object') return String(v);
  const bytes = (u) => `${Array.from(u.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')}${u.length > 16 ? '…' : ''} (${u.length} bytes)`;
  if (v instanceof Uint8Array) return bytes(v);
  const plain = (_, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? bytes(x) : typeof x === 'string' ? cut(x, MAX_TEXT) : x);
  return cut(oneLine(JSON.stringify(v instanceof Map ? Object.fromEntries(v) : v, plain)), MAX_VALUE);
}

/** Does a call tree carry words the site chose? */
export function hasProse(calls) {
  const words = (v) => (v !== null && typeof v === 'object' ? !(v instanceof Uint8Array) && Object.values(v).some(words) : isProse(v));
  return calls.some((c) => c.args.some(words) || hasProse(c.subs));
}

/**
 * Everything these calls can take out of `vault`: token units added up per token, and single NFTs. A token or an
 * NFT only leaves an account through a call of its own contract, so none can hide inside another call.
 */
export function leaving(calls, vault) {
  const tokens = new Map();
  const nfts = [];
  const walk = (c) => {
    const [from, , third] = c.args;
    const what = c.fn === 'transfer' && c.args.length === 3 && c.args[1] !== vault ? third : c.fn === 'burn' && c.args.length === 2 ? c.args[1] : null;
    if (from === vault && typeof what === 'bigint') tokens.set(c.contract, (tokens.get(c.contract) ?? 0n) + what);
    else if (from === vault && typeof what === 'number') nfts.push({ contract: c.contract, tokenId: what });
    c.subs.forEach(walk);
  };
  calls.forEach(walk);
  return { tokens: [...tokens].map(([contract, units]) => ({ contract, units })), nfts };
}

/**
 * Why a site's request cannot be signed, in plain words. STEQ's own sentences stay as they are. `token`: the site
 * calls a token STEQ knows, whose error numbers have a fixed meaning; any other contract picks its own.
 */
export function whyNot(message, here, other, token = false) {
  const m = String(message);
  const [, kind, code] = /Error\((\w+), #?(\w+)\)/.exec(m) ?? [];
  if (token && kind === 'Contract' && code === '10') return 'there is not enough in your vault for this';
  if (token && kind === 'Contract' && code === '13') return 'the receiving account cannot hold this asset: it has no trustline for it';
  if (kind === 'Storage' && code === 'MissingValue') return `something this request needs does not exist on ${here}. The site may be on ${other}: switch the network in STEQ or on the site, then ask again.`;
  if ((kind === 'WasmVm' && code === 'MissingValue') || kind === 'Value') return 'the contract does not understand this request: the site calls something it does not have, or in the wrong way';
  if (kind === 'WasmVm' && code === 'InvalidAction') return 'the contract stopped with an error of its own, so this request cannot work';
  if (kind === 'Contract') return `the contract refused this request (its error number ${code}). The site can tell you what that means.`;
  if (kind === 'Budget') return 'this request is too large for the network';
  if (kind) return `the network could not run this request (${kind}, ${code}). Nothing was signed.`;
  if (/HostError|XDR|BigInt|undefined|not a function|not iterable|Cannot |Unexpected|simulation failed/.test(m)) return 'the site sent a request that STEQ cannot read';
  return m;
}
