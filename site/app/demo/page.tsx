'use client';

import { useEffect, useState } from 'react';
import { Address, Asset, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc } from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { SteqModule, STEQ_ID, waitForSteq } from '../../lib/steq-module';

const RPC: Record<string, string> = {
  PUBLIC: 'https://mainnet.sorobanrpc.com',
  TESTNET: 'https://soroban-testnet.stellar.org',
};
const EXPERT: Record<string, string> = {
  PUBLIC: 'https://stellar.expert/explorer/public',
  TESTNET: 'https://stellar.expert/explorer/testnet',
};
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

type Kit = typeof import('@creit.tech/stellar-wallets-kit').StellarWalletsKit;

export default function Demo() {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [net, setNet] = useState<{ network: string; networkPassphrase: string } | null>(null);
  const [log, setLog] = useState<{ ok: boolean; text: string; link?: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('Sign in to the STEQ demo');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('0.1');

  const push = (ok: boolean, text: string, link?: string) => setLog((l) => [{ ok, text, link }, ...l]);

  useEffect(() => {
    void waitForSteq().then((p) => setInstalled(Boolean(p)));
    void import('@creit.tech/stellar-wallets-kit').then(({ StellarWalletsKit }) => {
      StellarWalletsKit.init({ modules: [new SteqModule()], selectedWalletId: STEQ_ID });
      setKit(() => StellarWalletsKit);
    });
  }, []);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      const err = e as { message?: string; code?: number };
      push(false, `${label}: ${err?.message ?? String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  const connect = () =>
    run('Connect', async () => {
      if (!kit) throw new Error('Wallets Kit is still loading');
      const { address } = await kit.authModal();
      const n = await kit.getNetwork();
      setAddress(address);
      setNet(n);
      setTo((t) => t || address);
      push(true, `Connected through Stellar Wallets Kit: ${address} on ${n.network}`);
    });

  const signMessage = () =>
    run('Sign message', async () => {
      if (!kit || !address || !net) throw new Error('connect first');
      const { signedMessage } = await kit.signMessage(message, { networkPassphrase: net.networkPassphrase, address });
      // Check it in the browser against the key the vault contract stores on chain.
      const steq = await waitForSteq();
      const { publicKey } = await steq!.getPublicKey();
      const prefix = utf8ToBytes('Stellar Signed Message:\n');
      const body = utf8ToBytes(message);
      const buf = new Uint8Array(prefix.length + body.length);
      buf.set(prefix);
      buf.set(body, prefix.length);
      const ok = ml_dsa65.verify(b64(signedMessage), sha256(buf), b64(publicKey), { context: utf8ToBytes('steq/v1') });
      push(ok, `ML-DSA-65 message signature (${b64(signedMessage).length} bytes) ${ok ? 'verified' : 'FAILED'} against the vault's on-chain public key (${b64(publicKey).length} bytes)`);
    });

  const transfer = () =>
    run('Transfer', async () => {
      if (!kit || !address || !net) throw new Error('connect first');
      const units = BigInt(Math.round(Number(amount) * 1e7));
      if (!(units > 0n)) throw new Error('enter an amount');
      const xlm = Asset.native().contractId(net.networkPassphrase);
      // Any source works: STEQ keeps only the contract call and pays the fee with its courier.
      const placeholder = Keypair.random().publicKey();
      const tx = new TransactionBuilder(new (await import('@stellar/stellar-sdk')).Account(placeholder, '0'), { fee: '100', networkPassphrase: net.networkPassphrase })
        .addOperation(
          Operation.invokeContractFunction({
            contract: xlm,
            function: 'transfer',
            args: [Address.fromString(address).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(units, { type: 'i128' })],
          }),
        )
        .setTimeout(300)
        .build();
      const { signedTxXdr } = await kit.signTransaction(tx.toXDR(), { networkPassphrase: net.networkPassphrase, address });
      const server = new rpc.Server(RPC[net.network]);
      const signed = TransactionBuilder.fromXDR(signedTxXdr, net.networkPassphrase);
      const sent = await server.sendTransaction(signed);
      if (sent.status === 'ERROR') throw new Error('the network refused the transaction');
      for (let i = 0; i < 30; i++) {
        const r = await server.getTransaction(sent.hash);
        if (r.status === 'SUCCESS') {
          push(true, `${amount} XLM sent from the vault, signed with ML-DSA-65`, `${EXPERT[net.network]}/tx/${sent.hash}`);
          return;
        }
        if (r.status === 'FAILED') throw new Error(`transaction failed: ${sent.hash}`);
        await new Promise((res) => setTimeout(res, 1500));
      }
      throw new Error(`not confirmed yet: ${sent.hash}`);
    });

  const btn = 'inline-flex h-11 items-center justify-center rounded-xl bg-ink px-5 text-[14px] font-semibold text-white hover:bg-black disabled:opacity-40';
  const input = 'h-11 w-full rounded-xl border border-black/15 bg-white px-3 text-[14px]';

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-8 px-6 py-14">
      <div className="flex flex-col gap-3">
        <a href="/" className="text-[14px] text-soft hover:text-ink">
          ← STEQ
        </a>
        <h1 className="font-display text-4xl font-bold tracking-tight">dApp demo</h1>
        <p className="text-[16px] leading-relaxed text-soft">
          A tiny dApp that connects to STEQ through Stellar Wallets Kit, like any Stellar wallet. Every request opens STEQ&apos;s approval window, and the vault signs with
          ML-DSA-65. Use testnet in STEQ to try it for free.
        </p>
        <p className={`text-[14px] font-medium ${installed ? 'text-good' : 'text-soft'}`}>
          {installed === null ? 'Looking for STEQ…' : installed ? 'STEQ extension found (window.steq).' : 'STEQ extension not found in this browser.'}
        </p>
      </div>

      <section className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-6">
        <h2 className="font-display text-lg font-semibold">1. Connect</h2>
        {address ? (
          <p className="font-mono text-[13px] break-all">
            {address} <span className="text-soft">({net?.network})</span>
          </p>
        ) : (
          <button className={btn} disabled={!kit || busy !== null} onClick={connect}>
            Connect wallet
          </button>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-6">
        <h2 className="font-display text-lg font-semibold">2. Sign a message (SEP-53)</h2>
        <input className={input} value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Message" />
        <button className={btn} disabled={!address || busy !== null} onClick={signMessage}>
          Sign and verify
        </button>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-6">
        <h2 className="font-display text-lg font-semibold">3. Send XLM from the vault (signTransaction)</h2>
        <input className={`${input} font-mono text-[12.5px]`} value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="G... or C... recipient" aria-label="Recipient" />
        <input className={input} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-label="Amount in XLM" />
        <button className={btn} disabled={!address || !to || busy !== null} onClick={transfer}>
          Sign and submit
        </button>
        <p className="text-[13px] text-soft">The default recipient is your own vault, so no funds leave it; the vault still has to sign.</p>
      </section>

      {log.length > 0 && (
        <section className="flex flex-col gap-2">
          {log.map((l, i) => (
            <p key={i} className={`rounded-xl px-4 py-3 text-[13.5px] break-words ${l.ok ? 'bg-good/10 text-good' : 'bg-bad/10 text-bad'}`}>
              {l.text}{' '}
              {l.link && (
                <a href={l.link} target="_blank" rel="noreferrer" className="underline">
                  view
                </a>
              )}
            </p>
          ))}
        </section>
      )}
    </main>
  );
}
