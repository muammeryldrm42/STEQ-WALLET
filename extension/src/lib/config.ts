import type { NetworkName } from './messages';

/**
 * Factory contract per network. Testnet is live; mainnet is filled in after
 * `npm run deploy:mainnet` (see deployments/mainnet.json).
 */
export const FACTORY: Record<NetworkName, string | null> = {
  testnet: 'CB4EIOBXB2XUJ67QLRA2XDRHK36CNIAYTDWRDEXRPITGPNNDP6FZYHJR',
  mainnet: null,
};

/** Minimum courier balance before the wallet lets it pay for a vault deployment, in XLM. */
export const COURIER_MIN_XLM = 5;
