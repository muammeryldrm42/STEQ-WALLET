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
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 48 48%22%3E%3Crect width=%2248%22 height=%2248%22 rx=%2211%22 fill=%22%235EEAD4%22/%3E%3Cpath d=%22M36 11H18Q12 11 12 17V18Q12 24 18 24H30Q36 24 36 30V31Q36 37 30 37H12%22 fill=%22none%22 stroke=%22%230A0C0F%22 stroke-width=%226%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22/%3E%3C/svg%3E';

export class SteqModule implements ModuleInterface {
  moduleType = ModuleType.HOT_WALLET;
  productId = STEQ_ID;
  productName = 'STEQ (post-quantum)';
  productUrl = 'https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn';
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
