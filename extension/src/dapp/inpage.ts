// Runs in the web page. Exposes window.steq, a SEP-43 style wallet API, and
// forwards every call to the STEQ content script. Nothing here holds keys:
// the background service worker decides, and every request that signs
// something opens a STEQ approval window first.

type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void };

(() => {
  const w = window as unknown as { steq?: unknown };
  if (w.steq) return;
  const pending = new Map<string, Pending>();
  let seq = 0;

  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window || ev.origin !== window.location.origin) return;
    const d = ev.data as { source?: string; id?: string; result?: unknown; error?: { code: number; message: string } };
    if (d?.source !== 'steq-content' || !d.id) return;
    const p = pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    if (d.error) p.reject(d.error);
    else p.resolve(d.result);
  });

  function request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = `steq-${Date.now()}-${++seq}`;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      window.postMessage({ source: 'steq-inpage', id, method, params }, window.location.origin);
    });
  }

  type Opts = { networkPassphrase?: string; address?: string };
  const steq = Object.freeze({
    isSteq: true,
    version: '1',
    /** Asks the user to connect this site. Returns the vault (C...) address. */
    getAddress: (params?: { skipRequestAccess?: boolean }) => request<{ address: string }>('getAddress', { skipRequestAccess: Boolean(params?.skipRequestAccess) }),
    getNetwork: () => request<{ network: string; networkPassphrase: string }>('getNetwork'),
    /** The vault's ML-DSA-65 public key (base64), the same one its public_key() returns on chain. */
    getPublicKey: () => request<{ publicKey: string; algorithm: 'ML-DSA-65' }>('getPublicKey'),
    /** The courier (G...) that pays the vault's network fees. Connected sites only. */
    getCourier: () => request<{ address: string }>('getCourier'),
    /**
     * Signs a Soroban contract call from the vault. Only the transaction's single
     * invokeHostFunction operation is used: STEQ simulates it again with its courier
     * as source and fee payer, so the returned transaction has a different source
     * than the one you built. Submit the returned XDR as it is.
     */
    signTransaction: (xdr: string, opts?: Opts) => request<{ signedTxXdr: string; signerAddress: string }>('signTransaction', { xdr, opts: opts ?? {} }),
    /**
     * Signs a Soroban authorization preimage (base64 HashIdPreimage). Returns the raw
     * ML-DSA-65 signature (base64, 3309 bytes); put it in the entry's credentials as
     * an ScVal of type bytes.
     */
    signAuthEntry: (authEntry: string, opts?: Opts) => request<{ signedAuthEntry: string; signerAddress: string }>('signAuthEntry', { authEntry, opts: opts ?? {} }),
    /** SEP-53 message signature (ML-DSA-65, base64), checkable against getPublicKey(). */
    signMessage: (message: string, opts?: Opts) => request<{ signedMessage: string; signerAddress: string }>('signMessage', { message, opts: opts ?? {} }),
    disconnect: () => request<void>('disconnect'),
  });
  Object.defineProperty(window, 'steq', { value: steq, writable: false, configurable: false });
  window.dispatchEvent(new Event('steq#initialized'));
})();
