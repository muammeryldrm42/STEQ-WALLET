// Which courier is a wallet using?
//
// Couriers are numbered keys from the same words, and rotating moves on to the next number. Which
// number is in use is kept in the browser only, so a reinstalled wallet, or a second browser, has to
// read it from the ledger. Everything here works on public account entries and needs no key.
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { INCLUSION_FEE_STROOPS } from './fees.mjs';

/** Couriers are read this many at a time, in one request. */
export const COURIER_WINDOW = 20;
/** What emptying a courier leaves on it above its account reserve, before that payment's own fee (0.1 XLM). */
export const COURIER_LEAVES_STROOPS = 1_000_000n;
/** Spare XLM worth mentioning on another courier (0.5 XLM); a rotated courier keeps less than that. */
export const COURIER_WORTH_STROOPS = 5_000_000n;

/** Unasked-for crumbs others send (0.0001 XLM at a time on mainnet): up to 0.01 XLM is overlooked. */
const DUST_STROOPS = 100_000n;
const keyOf = (address) => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }));

/**
 * The accounts among `addresses` that exist, in order. `first` is the courier number of the first one.
 * A new account's sequence number starts at (its ledger << 32), which gives the ledger that created it.
 */
export async function readCouriers(server, addresses, first = 0) {
  if (!addresses.length) return [];
  const { entries } = await server.getLedgerEntries(...addresses.map(keyOf));
  const found = new Map((entries ?? []).map((e) => [e.key.toXdr('base64'), e.val.account]));
  return addresses.flatMap((address, i) => {
    const a = found.get(keyOf(address).toXdr('base64'));
    if (!a) return [];
    return {
      index: first + i,
      address,
      balance: BigInt(String(a.balance)),
      subEntries: Number(a.numSubEntries),
      createdIn: Number(BigInt(String(a.seqNum)) >> 32n),
      // the ledger of the last transaction this account sent, 0 if it never sent one
      lastSentIn: Number(a.ext?.v1?.ext?.v2?.ext?.v3?.seqLedger ?? 0),
    };
  });
}

/** XLM above the account reserve (1 XLM plus 0.5 per trustline or other entry), in stroops. */
const aboveReserve = (c) => c.balance - BigInt(2 + c.subEntries) * 5_000_000n;

/** XLM the courier can give away, in stroops: the same rule as spendableXlm. */
export function spareXlm(c) {
  const spare = aboveReserve(c) - COURIER_LEAVES_STROOPS;
  return spare > 0n ? spare : 0n;
}

/**
 * Did the wallet move on from courier `a` to `b`? The ledger shows it in one of two ways:
 *   1. the last transaction `a` ever sent created `b`; whatever others send to `a` later changes nothing
 *   2. `b` existed already and `a` was then emptied the way STEQ empties a courier, down to its
 *      reserve and 0.1 XLM (less that payment's fee, plus dust)
 */
export function rotatedTo(a, b) {
  if (!a.lastSentIn || b.createdIn > a.lastSentIn) return false;
  if (b.createdIn === a.lastSentIn) return true;
  const left = aboveReserve(a);
  return left >= COURIER_LEAVES_STROOPS - INCLUSION_FEE_STROOPS && left <= COURIER_LEAVES_STROOPS + DUST_STROOPS;
}

/**
 * The courier the wallet should be using: from number `current`, along every rotation the ledger shows.
 * If that number is not on the ledger at all, it starts from the first later one that is.
 * `established` is false for words that have no vault yet, such as a wallet just imported from Freighter:
 * there the first account stays the courier for as long as it can pay, whatever its other accounts are.
 * Returns `current` when there is nothing to follow.
 */
export function latestCourier(couriers, current, established = true) {
  const later = couriers.filter((c) => c.index > current).sort((a, b) => a.index - b.index);
  let at = couriers.find((c) => c.index === current);
  if (!established && (!at || spareXlm(at) >= COURIER_WORTH_STROOPS)) return current;
  at ??= later.shift();
  if (!at) return current;
  for (const next of later) {
    if (!rotatedTo(at, next)) break;
    at = next;
  }
  return at.index;
}
