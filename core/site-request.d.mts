import type { Decoded } from './steq-core.mjs';

export declare function oneLine(text: unknown): string;
export declare function showMessage(text: unknown): string;
export declare function showArg(value: unknown): string;
export declare function hasProse(calls: Decoded[]): boolean;
/** What these calls can take out of `vault`. */
export declare function leaving(calls: Decoded[], vault: string): {
  tokens: { contract: string; units: bigint }[];
  nfts: { contract: string; tokenId: number }[];
};
export declare function whyNot(message: string, here: string, other: string, token?: boolean): string;
