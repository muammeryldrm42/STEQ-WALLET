import type { NetworkConfig, Server } from './network.mjs';

/** How many times above its normal price testnet's rent is right now. */
export declare function rentTimes(server: Server): Promise<number>;
/** @returns whether it had to wait for friendbot */
export declare function enoughTestXlm(server: Server, cfg: NetworkConfig, address: string, needed: bigint, spendable: () => Promise<bigint>): Promise<boolean>;
