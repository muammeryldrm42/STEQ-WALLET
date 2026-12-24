/** Argon2id settings: iterations, memory in KiB, lanes. */
export interface KdfParams {
  t: number;
  m: number;
  p: number;
}
/** A text encrypted with a password: safe to store as JSON. Bytes are hex. */
export interface Box {
  v: number;
  kdf: string;
  params: KdfParams;
  salt: string;
  iv: string;
  ct: string;
}
export declare const KDF_PARAMS: KdfParams;
export declare const MIN_PASSWORD_LENGTH: number;
export declare function seal(plaintext: string, password: string): Promise<Box>;
/** Throws on a wrong password, and when there is no box to open. */
export declare function open(box: Box | null | undefined, password: string): Promise<string>;
