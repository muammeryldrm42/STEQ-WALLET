// STEQ module for Stellar Wallets Kit (v2). Drop it into any dApp that uses the kit:
//
//   import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
//   import { SteqModule } from './steq-module';
//   StellarWalletsKit.init({ modules: [new SteqModule(), ...yourOtherModules] });
//
// It talks to window.steq, which the STEQ extension injects into every https page.
// STEQ's address is a Soroban contract (C...): the vault. signTransaction returns a
// ready-to-submit transaction whose source and fee payer is STEQ's courier account.
import { ModuleType, type ModuleInterface } from '@creit.tech/stellar-wallets-kit';

export const STEQ_ID = 'steq';

type Opts = { networkPassphrase?: string; address?: string; path?: string };
interface SteqProvider {
  isSteq: true;
  getAddress(p?: { skipRequestAccess?: boolean }): Promise<{ address: string }>;
  getNetwork(): Promise<{ network: string; networkPassphrase: string }>;
  getPublicKey(): Promise<{ publicKey: string; algorithm: 'ML-DSA-87' }>;
  getCourier(): Promise<{ address: string }>;
  signTransaction(xdr: string, opts?: Opts): Promise<{ signedTxXdr: string; signerAddress: string }>;
  signAuthEntry(authEntry: string, opts?: Opts): Promise<{ signedAuthEntry: string; signerAddress: string }>;
  signMessage(message: string, opts?: Opts): Promise<{ signedMessage: string; signerAddress: string }>;
  disconnect(): Promise<void>;
}

export function steqProvider(): SteqProvider | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as { steq?: SteqProvider }).steq;
}

/** Resolves once window.steq is there (the extension injects it at page start), or after `ms`. */
export function waitForSteq(ms = 800): Promise<SteqProvider | undefined> {
  const now = steqProvider();
  if (now || typeof window === 'undefined') return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(steqProvider());
    window.addEventListener('steq#initialized', done, { once: true });
    setTimeout(done, ms);
  });
}

const ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0b0b0f"/><path d="M20 22h24M20 32h24M20 42h24" stroke="#7c8cff" stroke-width="5" stroke-linecap="round"/></svg>',
  );

export class SteqModule implements ModuleInterface {
  moduleType = ModuleType.HOT_WALLET;
  productId = STEQ_ID;
  productName = 'STEQ (post-quantum)';
  productUrl = 'https://github.com/muammeryldrm42/STEQ-WALLET';
  productIcon = ICON;

  private async wallet(): Promise<SteqProvider> {
    const p = await waitForSteq();
    if (!p) throw { code: -1, message: 'STEQ is not installed' };
    return p;
  }

  async isAvailable(): Promise<boolean> {
    return Boolean(await waitForSteq());
  }

  async getAddress(params?: { path?: string; skipRequestAccess?: boolean }) {
    return (await this.wallet()).getAddress({ skipRequestAccess: params?.skipRequestAccess });
  }

  async signTransaction(xdr: string, opts?: Opts) {
    return (await this.wallet()).signTransaction(xdr, opts);
  }

  async signAuthEntry(authEntry: string, opts?: Opts) {
    return (await this.wallet()).signAuthEntry(authEntry, opts);
  }

  async signMessage(message: string, opts?: Opts) {
    return (await this.wallet()).signMessage(message, opts);
  }

  async getNetwork() {
    return (await this.wallet()).getNetwork();
  }

  async disconnect() {
    await (await this.wallet()).disconnect();
  }
}
