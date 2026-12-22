// Finds spending permissions inside the calls a website asks the vault to authorize.
// A permission is different from a payment: nothing moves now, but the spender can take
// the tokens later without another signature. That is how most "drainer" sites work, so
// the approval window names it instead of showing it as one more contract call.
//
// Permissions given earlier are found again from the `approve` events contracts publish, so the wallet can
// list the ones that still work and take them back.
import { Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { nftCall, readCall, scanEvents } from './wallet.mjs';

/** About how long until `ledger`, in words. */
export function untilText(ledger, latest) {
  const min = Math.round(((Number(ledger) - Number(latest)) * 5) / 60);
  if (min <= 0) return 'already expired';
  if (min < 120) return `about ${min} minutes`;
  if (min < 48 * 60) return `about ${Math.round(min / 60)} hours`;
  return `about ${Math.round(min / 1440)} days`;
}

/** An amount no one means literally: apps ask for it to never have to ask again. */
const UNLIMITED = 10n ** 24n;

/**
 * Every permission in the decoded call trees, nested calls included:
 *   token   approve(from, spender, amount: i128, expiration_ledger)      SEP-41
 *   nft     approve(approver, approved, token_id: u32, live_until)       SEP-50
 *   nftAll  approve_for_all(owner, operator, live_until)                 SEP-50
 * An amount of 0, or an expiry of 0, takes a permission back (`revoke`).
 */
export function findApprovals(calls) {
  const out = [];
  const walk = (c) => {
    const a = c.args ?? [];
    if (c.fn === 'approve' && a.length === 4) {
      if (typeof a[2] === 'bigint') {
        out.push({ kind: 'token', contract: c.contract, spender: String(a[1]), amount: a[2], unlimited: a[2] >= UNLIMITED, until: Number(a[3]), revoke: a[2] <= 0n });
      } else {
        out.push({ kind: 'nft', contract: c.contract, spender: String(a[1]), tokenId: Number(a[2]), until: Number(a[3]), revoke: Number(a[3]) === 0 });
      }
    } else if (c.fn === 'approve_for_all' && a.length === 3) {
      out.push({ kind: 'nftAll', contract: c.contract, spender: String(a[1]), until: Number(a[2]), revoke: Number(a[2]) === 0 });
    }
    for (const s of c.subs ?? []) walk(s);
  };
  for (const c of calls ?? []) walk(c);
  return out;
}

const word = (w) => xdr.ScVal.scvSymbol(w).toXDR('base64');

/**
 * Permissions `owner` gave or took back between two ledgers, oldest first, from the contracts' events:
 *   ("approve", owner, spender, [asset]) with (amount, live_until)      tokens
 *   ("approve", owner, token_id) with (approved, live_until)            one NFT
 *   ("approve_for_all", owner) with (operator, live_until)              every NFT of a collection
 * The values come as a list or as a map, depending on the contract.
 */
export async function approvalEvents(server, owner, range) {
  const me = Address.fromString(owner).toScVal().toXDR('base64');
  const filters = ['approve', 'approve_for_all'].map((w) => ({ type: 'contract', topics: [[word(w), me, '**']] }));
  const { events, lastLedger, complete } = await scanEvents(server, filters, { ...range, step: 8000 });
  const found = [];
  for (const ev of events) {
    try {
      const v = scValToNative(ev.value);
      const [what, until] = Array.isArray(v) ? v : [v.amount ?? v.approved ?? v.operator, v.live_until_ledger ?? v.expiration_ledger];
      const about = ev.topic[2] ? scValToNative(ev.topic[2]) : null;
      const base = { contract: String(ev.contractId), until: Number(until), at: Date.parse(ev.ledgerClosedAt), hash: ev.txHash };
      if (scValToNative(ev.topic[0]) === 'approve_for_all') found.push({ ...base, kind: 'nftAll', spender: String(what) });
      else if (typeof about === 'number') found.push({ ...base, kind: 'nft', spender: String(what), tokenId: about });
      else if (typeof what === 'bigint') found.push({ ...base, kind: 'token', spender: String(about), amount: what });
    } catch {
      // an event we cannot decode is skipped, never guessed
    }
  }
  return { found, lastLedger, complete };
}

/** Same permission: a later one replaces it. */
const permissionKey = (p) => [p.kind, p.contract, p.kind === 'nft' ? p.tokenId : p.spender].join(':');

/** The last word on every permission, without the ones taken back or run out by ledger `latest`. */
export function openPermissions(list, latest) {
  const last = new Map();
  for (const p of list) last.set(permissionKey(p), { ...last.get(permissionKey(p)), ...p });
  return [...last.values()].filter((p) => p.until >= latest && !(p.kind === 'token' && BigInt(p.amount) <= 0n));
}

/** What is left of a permission right now, asked from the contract: the amount, 1n for an NFT, 0n when it is gone, null when it does not answer. */
export async function permissionLeft(server, cfg, owner, p) {
  const [me, spender] = [owner, p.spender].map((a) => Address.fromString(a).toScVal());
  try {
    if (p.kind === 'token') {
      const left = await readCall(server, cfg, p.contract, 'allowance', [me, spender]);
      return left === undefined ? null : BigInt(left);
    }
    if (p.kind === 'nft') {
      const approved = await readCall(server, cfg, p.contract, 'get_approved', [xdr.ScVal.scvU32(p.tokenId)]);
      return approved === undefined ? null : approved === p.spender ? 1n : 0n;
    }
    const all = await readCall(server, cfg, p.contract, 'is_approved_for_all', [me, spender]);
    return all === undefined ? null : all ? 1n : 0n;
  } catch {
    return null;
  }
}

/** The host function that takes a permission back, and the only authorization it may ask for. */
export function revokeCall(owner, p, latest) {
  const [me, spender] = [owner, p.spender].map((a) => Address.fromString(a).toScVal());
  const u32 = (n) => xdr.ScVal.scvU32(n);
  if (p.kind === 'token') {
    // an amount of 0; some contracts also want an expiry that has not passed yet
    const until = latest + 100;
    return { func: nftCall(p.contract, 'approve', [me, spender, nativeToScVal(0n, { type: 'i128' }), u32(until)]), expected: { contract: p.contract, fn: 'approve', args: [owner, p.spender, 0n, until] } };
  }
  if (p.kind === 'nft') return { func: nftCall(p.contract, 'approve', [me, spender, u32(p.tokenId), u32(0)]), expected: { contract: p.contract, fn: 'approve', args: [owner, p.spender, p.tokenId, 0] } };
  return { func: nftCall(p.contract, 'approve_for_all', [me, spender, u32(0)]), expected: { contract: p.contract, fn: 'approve_for_all', args: [owner, p.spender, 0] } };
}
