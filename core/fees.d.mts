export declare const INCLUSION_FEE_STROOPS: bigint;
export declare const HIGH_FEE_STROOPS: bigint;
export declare const DEFAULT_FEE_CAP_STROOPS: bigint;
export declare const MAX_PLAIN_FEE_STROOPS: bigint;
export declare const TESTNET_FEE_CAP_STROOPS: bigint;
export declare function marginResourceFee(resourceFee: bigint | number | string | null | undefined): bigint;
export declare function maxNetworkFee(resourceFee: bigint | number | string | null | undefined): bigint;
export declare class FeeTooHighError extends Error {
  constructor(fee: bigint | number | string, limit: bigint | number | string);
  fee: bigint;
  limit: bigint;
}
export declare function fmtXlm(stroops: bigint | number | string): string;
