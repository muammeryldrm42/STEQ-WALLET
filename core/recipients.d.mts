import type { Server } from './network.mjs';

export type ContractKind = 'wallet' | 'token' | 'contract' | 'none';

export declare function wasmExports(code: Uint8Array): string[];
export declare function contractKind(server: Server, address: string): Promise<ContractKind>;
/** @returns a warning, or null when the address is a wallet; throws where money could never come back from */
export declare function checkContract(server: Server, network: string, address: string, known: Map<string, string>): Promise<string | null>;
