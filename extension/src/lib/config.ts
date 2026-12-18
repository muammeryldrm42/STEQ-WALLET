import type { NetworkName } from './messages';

/**
 * Factory contract per network. Testnet is live; mainnet is filled in after
 * `npm run deploy:mainnet` (see deployments/mainnet.json).
 */
export const FACTORY: Record<NetworkName, string | null> = {
  testnet: 'CBUSH3J3KWDZ3ZT54C2X3OC2T5BPK7VLN7SKGQOTLE3W2I76VJW6Z4CP',
  mainnet: 'CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA',
};

/** Minimum courier balance before the wallet lets it pay for a vault deployment, in XLM. */
export const COURIER_MIN_XLM = 5;
