// Payments with a memo, for exchanges.
//
// An exchange gives all of its customers the same deposit address and tells their deposits apart by a
// memo. The vault is a contract: it pays with a contract call, and those cannot carry a memo. So a
// payment with a memo goes in two steps: the vault pays the courier (signed with ML-DSA-87), then the
// courier pays it on as an ordinary Stellar payment with the memo (signed with Ed25519). The same goes
// for M... addresses, which carry the customer's number inside the address.
import { Keypair, Memo, Operation, StrKey, extractBaseAddress, xdr } from '@stellar/stellar-sdk';
import { bytesToHex } from '@noble/hashes/utils.js';
import { newTx, rememberFee } from './network.mjs';

/** Fee bid of the payment itself: at most this many stroops (0.001 XLM), usually 100. */
export { INCLUSION_FEE_STROOPS as PAYMENT_FEE_STROOPS } from './fees.mjs';

const MAX_ID = 18446744073709551615n;

/** Can this memo also be sent as a number? Not with a leading zero: a number would lose it. */
export const isMemoId = (text) => /^(0|[1-9]\d{0,19})$/.test(String(text)) && BigInt(text) <= MAX_ID;

/** The memo the user typed, checked, or null when there is none. */
export function readMemo(text, type = 'text') {
  const value = String(text ?? '').trim();
  if (!value) return null;
  if (type === 'id') {
    if (!isMemoId(value)) throw new Error('an ID memo is a whole number without a leading zero; choose Text for anything else');
    return { type: 'id', value };
  }
  if (new TextEncoder().encode(value).length > 28) throw new Error('a memo is at most 28 characters');
  return { type: 'text', value };
}

/** Splits a recipient: M... addresses are an account plus a number. Null when it is not an address at all. */
export function readRecipient(address) {
  if (StrKey.isValidMed25519PublicKey(address)) return { kind: 'muxed', base: extractBaseAddress(address) };
  if (StrKey.isValidEd25519PublicKey(address)) return { kind: 'account', base: address };
  if (StrKey.isValidContract(address)) return { kind: 'contract', base: address };
  return null;
}

/** SEP-29: the owner of an account can put "config.memo_required" on the ledger, asking everyone for a memo. */
export async function memoRequired(server, account) {
  const res = await server.getLedgerEntries(
    xdr.LedgerKey.data(new xdr.LedgerKeyData({ accountId: Keypair.fromPublicKey(account).xdrAccountId(), dataName: 'config.memo_required' })),
  );
  const value = res.entries?.[0]?.val?.data?.dataValue?.value;
  return Boolean(value) && new TextDecoder().decode(value) === '1';
}

/**
 * Does an address look like an exchange's, or another service's? Almost every payment to one carries a
 * memo of its own; nobody's personal wallet looks like that. Judged by its latest payments (Horizon
 * records with their transactions), counting only XLM and listed assets: spam comes with memos too.
 * @param {Set<string>} listed "CODE:ISSUER" of the classic assets that count
 */
export function looksLikeService(payments, address, listed) {
  const real = payments.filter(
    (p) =>
      /^(path_)?payment/.test(p.type) &&
      p.to === address &&
      p.from !== address &&
      Number(p.amount) >= 0.1 &&
      (p.asset_type === 'native' || listed.has(`${p.asset_code}:${p.asset_issuer}`)),
  );
  const memos = real
    .map((p) => p.to_muxed_id ?? (['id', 'text'].includes(p.transaction?.memo_type) ? p.transaction.memo : ''))
    .filter((m) => /^[A-Za-z0-9_-]{4,28}$/.test(String(m ?? '')));
  return real.length >= 3 && memos.length / real.length >= 0.6 && new Set(memos.map(String)).size >= 3;
}

/** The payment can only be taken within this many ledgers (about a minute), so its outcome is always known. */
const PAY_LEDGERS = 12;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The payment is on the ledger as a failed one: nothing moved, and it can never go through again. */
export class RefusedError extends Error {}

/** Why the network refused a payment, in words, from its result. */
function refusal(result) {
  const code = result?.result?.results?.[0]?.tr?.paymentResult?.type;
  const why = {
    paymentNoDestination: 'there is no account at this address',
    paymentNoTrust: 'the address cannot hold this asset',
    paymentNotAuthorized: 'the address may not hold this asset',
    paymentLineFull: 'the address cannot take this much',
    paymentUnderfunded: 'the courier did not have enough',
  }[code];
  return new RefusedError(`the network refused the payment${why ? `: ${why}` : ''}`);
}

/** The nodes keep about a week of transactions: older ones have to be looked up elsewhere. */
export class ForgottenError extends Error {}

/**
 * Waits until the ledger settles a payment. Returns its hash once it went through, or null once it can
 * never go through any more: its last ledger has passed on the very node that has not seen it. Throws when
 * the network refused it, when nobody answers, or a ForgottenError when it is too long ago to tell.
 */
export async function settled(server, { hash, last }, again) {
  const giveUp = Date.now() + 4 * 60_000;
  for (;;) {
    let r = null;
    try {
      r = await server.getTransaction(hash);
    } catch {
      /* no answer: ask again */
    }
    if (r?.status === 'SUCCESS') {
      try {
        const fee = r.resultXdr.feeCharged;
        rememberFee(hash, BigInt((typeof fee === 'function' ? r.resultXdr.feeCharged() : fee).toString()));
      } catch {
        /* the fee stays unknown */
      }
      return hash;
    }
    if (r?.status === 'FAILED') throw refusal(r.resultXdr);
    if (r && Number(r.latestLedger) > last) {
      if (Number(r.oldestLedger) > last) throw new ForgottenError('that payment is too long ago for the nodes to know');
      return null;
    }
    if (Date.now() > giveUp) throw new Error('the network does not answer, so it is not known yet whether the payment went through');
    await sleep(1500);
    await again?.();
  }
}

/**
 * An ordinary payment from the courier, with a memo. It is never sent twice: a second transaction is only
 * made once the first one can no longer go through.
 * @param {{to: string, asset: import('@stellar/stellar-sdk').Asset, amount: string, memo: {type: 'text'|'id', value: string} | null,
 *   after?: number, onSend?: (sent: {hash: string, last: number}) => unknown}} payment
 *   `after` is the ledger that brought the money to the courier: nothing is built before the node has it.
 *   `onSend` is told about every transaction before it leaves, so that `settled` can answer for it later.
 * @returns {Promise<string>} the transaction hash
 */
export async function payWithMemo(server, cfg, courier, { to, asset, amount, memo, after = 0, onSend }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let now = 0;
    for (let i = 0; i < 20 && (now = Number((await server.getLatestLedger()).sequence)) < after; i++) await sleep(1000);
    const account = await server.getAccount(courier.publicKey());
    const last = now + PAY_LEDGERS;
    const builder = newTx(account, cfg).setLedgerbounds(0, last).addOperation(Operation.payment({ destination: to, asset, amount }));
    if (memo) builder.addMemo(memo.type === 'id' ? Memo.id(memo.value) : Memo.text(memo.value));
    const tx = builder.build();
    tx.sign(courier);
    const sent = { hash: bytesToHex(tx.hash()), last };
    await onSend?.(sent);
    let status = '';
    const send = async () => {
      if (status === 'PENDING' || status === 'DUPLICATE') return;
      status = (await server.sendTransaction(tx).catch(() => null))?.status ?? '';
    };
    await send();
    const hash = await settled(server, sent, send);
    if (hash) return hash;
  }
  throw new Error('the network did not take the payment in time');
}
