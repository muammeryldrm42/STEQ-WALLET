// One fee policy for every transaction the courier pays for.
//
// A Soroban transaction's fee has two parts: the inclusion fee (a bid to get
// into the ledger; only what the network needs is charged, usually 100 stroops)
// and the resource fee (CPU, reads, writes, rent; the unused refundable part
// comes back). STEQ declares a margin over the simulated resources because AMM
// state can move before the transaction lands. The fee shown before signing is
// the MAXIMUM the courier can be charged; the real charge is usually lower.

/** Inclusion fee bid declared on every transaction (stroops). */
export const INCLUSION_FEE_STROOPS = 10_000n;

/** Above this maximum fee a preview warns that the fee is unusually high (0.25 XLM). */
export const HIGH_FEE_STROOPS = 2_500_000n;

/** Without a preview, a transaction whose maximum fee is above this asks first (10 XLM). */
export const DEFAULT_FEE_CAP_STROOPS = 100_000_000n;

/** The fee field of an ordinary transaction holds at most this much (429 XLM). A larger fee needs a fee bump around it. */
export const MAX_PLAIN_FEE_STROOPS = 4_294_967_295n;

/** Testnet's own limit for one transaction (200,000 XLM): its money is free, so a high fee is no reason to stop there (core/testnet.mjs). */
export const TESTNET_FEE_CAP_STROOPS = 2_000_000_000_000n;

/** Resource fee declared for a simulated `resourceFee`: +40% and 10,000 stroops. */
export function marginResourceFee(resourceFee) {
  const r = BigInt(resourceFee ?? 0);
  if (r < 0n) throw new Error('invalid resource fee');
  return (r * 14n) / 10n + 10_000n;
}

/** The most the courier can be charged for a Soroban transaction with this simulated resource fee. */
export function maxNetworkFee(resourceFee) {
  const fee = INCLUSION_FEE_STROOPS + marginResourceFee(resourceFee);
  return fee > MAX_PLAIN_FEE_STROOPS ? fee + INCLUSION_FEE_STROOPS : fee; // a fee bump counts as one more operation
}

/** Thrown before signing when a transaction's maximum fee is above what was approved. */
export class FeeTooHighError extends Error {
  constructor(fee, limit) {
    super(`the network fee went up: at most ${fmtXlm(fee)} XLM now, ${fmtXlm(limit)} XLM was approved`);
    this.name = 'FeeTooHighError';
    this.fee = BigInt(fee);
    this.limit = BigInt(limit);
  }
}

/** Stroops as an XLM string with 7 decimals. */
export function fmtXlm(stroops) {
  const s = BigInt(stroops);
  return `${s / 10_000_000n}.${(s % 10_000_000n).toString().padStart(7, '0')}`;
}
