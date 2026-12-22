// Classic assets on the courier that STEQ does not list.
//
// The vault screens only know the tokens in knownAssets() and the launchpad's own tokens. An
// imported wallet (for example from Freighter) can hold any other classic asset. Moving one into the
// vault would hide it, so it stays on the courier and the wallet says so.

/**
 * @param {Array<{asset_type: string, asset_code?: string, asset_issuer?: string, balance: string}>} balances
 *   the `balances` array of a Horizon account
 * @param {Array<{code: string, asset?: {issuer?: string}}>} known the tokens the wallet lists
 * @returns {{code: string, issuer: string | null, amount: string}[]} what the account holds beyond them
 */
export function unlistedAssets(balances, known) {
  const listed = new Set(known.filter((k) => k.asset?.issuer).map((k) => `${k.code}:${k.asset.issuer}`));
  return (balances ?? [])
    .filter((b) => b.asset_type !== 'native' && Number(b.balance) > 0 && !listed.has(`${b.asset_code}:${b.asset_issuer}`))
    .map((b) => ({
      code: b.asset_type === 'liquidity_pool_shares' ? 'liquidity pool shares' : String(b.asset_code),
      issuer: b.asset_issuer ?? null,
      amount: String(b.balance).replace(/\.?0+$/, ''),
    }));
}
