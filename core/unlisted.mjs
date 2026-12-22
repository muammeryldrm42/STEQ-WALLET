// Tokens STEQ does not list.
//
// On the courier: an imported wallet (for example from Freighter) can hold any classic asset. Only the
// tokens in knownAssets() and the launchpad's own are moved into the vault, so any other one stays on the
// courier and the wallet says so.
//
// In the vault: anyone can send any token to it. The wallet reads such a token's name from its contract
// and shows it apart from the listed ones: a name proves nothing, a contract can call itself USDC.
import { Asset, StrKey, scValToNative } from '@stellar/stellar-sdk';
import { launchBalances, simulateCall, tokenBalance } from './wallet.mjs';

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

/** A name a stranger chose: one line, short, without invisible characters or ones that turn the text around. */
export const cleanLabel = (text, max) => String(text ?? '').normalize('NFKC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, max);

/** One answer from a contract nobody vouches for: undefined when it gives none that can be read. A node that does not answer is an error. */
async function ask(server, cfg, contract, fn) {
  const sim = await simulateCall(server, cfg, contract, fn, []);
  try {
    return sim.result ? scValToNative(sim.result.retval) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a token contract says about itself, or null when it does not answer like a token. `issuer` is only
 * given when the contract really is the one of that classic asset.
 */
export async function tokenInfo(server, cfg, contract) {
  const [symbol, decimals, name] = await Promise.all(['symbol', 'decimals', 'name'].map((fn) => ask(server, cfg, contract, fn)));
  if (typeof symbol !== 'string' || !Number.isInteger(decimals) || decimals < 0 || decimals > 30) return null;
  const [code, issuer] = String(name ?? '').split(':');
  const classic = StrKey.isValidEd25519PublicKey(issuer ?? '') && /^[A-Za-z0-9]{1,12}$/.test(code) && new Asset(code, issuer).contractId(cfg.passphrase) === contract;
  return {
    contract,
    code: cleanLabel(symbol, 12) || '?',
    name: classic ? code : cleanLabel(name, 32) || cleanLabel(symbol, 12) || 'Unnamed token',
    decimals,
    issuer: classic ? issuer : null,
  };
}

/** The contract of a token the user names: its address, or a classic asset as CODE:ISSUER. */
export function tokenContract(cfg, text) {
  const t = String(text ?? '').trim();
  if (StrKey.isValidContract(t)) return t;
  const [code, issuer] = t.split(/[:-]/);
  if (/^[A-Za-z0-9]{1,12}$/.test(code) && StrKey.isValidEd25519PublicKey(issuer ?? '')) return new Asset(code, issuer).contractId(cfg.passphrase);
  throw new Error('enter the token contract (C...), or a classic asset as CODE:ISSUER');
}

/** Balances of `holder` in contracts STEQ does not know: read from the ledger, and asked from the contract where nothing is found in the usual place. */
export async function otherBalances(server, cfg, contracts, holder) {
  const found = contracts.length ? await launchBalances(server, contracts, holder) : {};
  await Promise.all(
    contracts
      .filter((c) => !found[c])
      .slice(0, 20)
      .map(async (c) => {
        found[c] = await tokenBalance(server, cfg, c, holder).catch(() => 0n);
      }),
  );
  return found;
}
