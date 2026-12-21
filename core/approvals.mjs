// Finds spending permissions inside the calls a website asks the vault to authorize.
// A permission is different from a payment: nothing moves now, but the spender can take
// the tokens later without another signature. That is how most "drainer" sites work, so
// the approval window names it instead of showing it as one more contract call.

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
