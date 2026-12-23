'use client';

import { useEffect, useState } from 'react';
import { Address, Asset, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { SteqModule, STEQ_ID, waitForSteq } from '../../lib/steq-module';

const RPC: Record<string, string> = {
  PUBLIC: 'https://mainnet.sorobanrpc.com',
  TESTNET: 'https://soroban-testnet.stellar.org',
};
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
const connectTo = (network: string) => new rpc.Server(RPC[network], { timeout: 15_000 });
/** The ledger of this page's last transaction, per network: a node that is still behind it would show old balances. */
const lastLedger: Record<string, number> = {};
/** Simulates a read. A node that does not answer, or is behind, is asked again. */
async function simulate(server: rpc.Server, tx: Parameters<rpc.Server['simulateTransaction']>[0]) {
  for (let i = 0; ; i++) {
    const sim = await server.simulateTransaction(tx).catch((e: unknown) => {
      if (i >= 4) throw e;
      return null;
    });
    if (sim && (i >= 4 || Number(sim.latestLedger) >= (lastLedger[tx.networkPassphrase] ?? 0))) return sim;
    await sleep(700);
  }
}

/**
 * Sends a signed transaction and waits for the ledger. A busy network can answer "try again later", or drop a
 * transaction it has taken, so the same one is offered again every few seconds. It keeps its hash, so it can never
 * go through twice.
 */
async function submit(server: rpc.Server, tx: Parameters<rpc.Server['sendTransaction']>[0]) {
  const hash = Array.from(tx.hash(), (b: number) => b.toString(16).padStart(2, '0')).join('');
  for (let i = 0; i < 60; i++) {
    if (i === 0) {
      const answer = await server.sendTransaction(tx).catch(() => null);
      if (answer?.status === 'ERROR') throw new Error('the network refused the transaction, so nothing was sent. Try again.');
    } else if (i % 4 === 0) void server.sendTransaction(tx).catch(() => null);
    await sleep(1500);
    const r = await server.getTransaction(hash).catch(() => null);
    if (r?.status === 'SUCCESS') {
      lastLedger[tx.networkPassphrase] = r.ledger;
      return { hash, returnValue: r.returnValue };
    }
    if (r?.status === 'FAILED') throw new Error(`the transaction failed, nothing was moved: ${hash}`);
  }
  throw new Error(`the network has not taken this yet. It can still arrive within five minutes: look it up before you try again: ${hash}`);
}

const EXPERT: Record<string, string> = {
  PUBLIC: 'https://stellar.expert/explorer/public',
  TESTNET: 'https://stellar.expert/explorer/testnet',
};
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const xlmText = (u: bigint) => (Number(u) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 7 });

// STEQ Genesis: the same free collection as the mint in STEQ's NFTs tab (contracts/demo-nft).
// No mint price, no supply cap and no limit per vault; the art is drawn by the contract.
// keyed like RPC: the network names Wallets Kit returns
const GENESIS_NFT: Record<string, string | undefined> = {
  PUBLIC: 'CC3SNEOJKUYWNSZEYCPJ2UP4W76ETV3DYTO7RQSCJURKL4X36FH4CDFC',
  TESTNET: 'CCX74JYCYW66UZNDVC6DVK7HAAH4MRHKNC46RZXMRAA6G3YM44D57QSX',
};

/** A read-only contract call, simulated (nothing is sent). */
async function readContract(server: rpc.Server, passphrase: string, contract: string, fn: string, args: ReturnType<typeof nativeToScVal>[] = []): Promise<unknown> {
  const source = new (await import('@stellar/stellar-sdk')).Account(Keypair.random().publicKey(), '0');
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: passphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
    .setTimeout(30)
    .build();
  const sim = await simulate(server, tx);
  if (!('result' in sim) || !sim.result) throw new Error(`could not read ${fn}`);
  return scValToNative(sim.result.retval);
}

/** XLM balance of a G or C address, read with a simulated balance() call. */
async function xlmBalance(server: rpc.Server, passphrase: string, holder: string): Promise<bigint> {
  const xlm = Asset.native().contractId(passphrase);
  const source = new (await import('@stellar/stellar-sdk')).Account(Keypair.random().publicKey(), '0');
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: xlm, function: 'balance', args: [Address.fromString(holder).toScVal()] }))
    .setTimeout(30)
    .build();
  const sim = await simulate(server, tx);
  if (!('result' in sim) || !sim.result) return 0n;
  return BigInt(scValToNative(sim.result.retval) as bigint);
}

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
  const [courier, setCourier] = useState<string | null>(null);
  const [minted, setMinted] = useState<{ id: number; name: string; image: string; owned: number } | null>(null);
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
      // Default recipient: the courier, the user's own fee-paying G account, so the funds
      // stay theirs and both balances visibly move. Falls back to the vault itself.
      let c: string | null = null;
      try {
        c = (await (await waitForSteq())!.getCourier()).address;
      } catch {
        c = null;
      }
      setCourier(c);
      setTo((t) => t || c || address);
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
      const ok = ml_dsa87.verify(b64(signedMessage), sha256(buf), b64(publicKey), { context: utf8ToBytes('steq/v1') });
      push(ok, `ML-DSA-87 message signature (${b64(signedMessage).length} bytes) ${ok ? 'verified' : 'FAILED'} against the vault's on-chain public key (${b64(publicKey).length} bytes)`);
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
      const server = connectTo(net.network);
      const watch = [...new Set([address, to, ...(courier ? [courier] : [])])];
      const before = await Promise.all(watch.map((a) => xlmBalance(server, net.networkPassphrase, a)));
      const { signedTxXdr } = await kit.signTransaction(tx.toXDR(), { networkPassphrase: net.networkPassphrase, address });
      const signed = TransactionBuilder.fromXDR(signedTxXdr, net.networkPassphrase);
      const { hash } = await submit(server, signed);
      const after = await Promise.all(watch.map((a) => xlmBalance(server, net.networkPassphrase, a)));
      const label = (a: string) => (a === address ? 'Vault' : a === courier ? 'Courier' : `Recipient ${short(a)}`);
      const lines = watch.map((a, i) => `${label(a)}: ${xlmText(before[i])} → ${xlmText(after[i])} XLM`);
      const note =
        to === address
          ? ' The vault paid itself, so its balance stays the same.'
          : courier && watch.includes(courier)
            ? ' The courier also paid the network fee.'
            : '';
      push(true, `${amount} XLM sent from the vault to ${to === address ? 'itself' : to === courier ? 'your courier' : short(to)}, signed with ML-DSA-87. ${lines.join(' · ')}.${note}`, `${EXPERT[net.network]}/tx/${hash}`);
    });

  const mintTest = () =>
    run('Mint', async () => {
      if (!kit || !address || !net) throw new Error('connect first');
      const nft = GENESIS_NFT[net.network];
      if (!nft) throw new Error(`STEQ Genesis is not on ${net.network}`);
      const placeholder = Keypair.random().publicKey();
      const tx = new TransactionBuilder(new (await import('@stellar/stellar-sdk')).Account(placeholder, '0'), { fee: '100', networkPassphrase: net.networkPassphrase })
        .addOperation(Operation.invokeContractFunction({ contract: nft, function: 'mint', args: [Address.fromString(address).toScVal()] }))
        .setTimeout(300)
        .build();
      const server = connectTo(net.network);
      const { signedTxXdr } = await kit.signTransaction(tx.toXDR(), { networkPassphrase: net.networkPassphrase, address });
      const { hash, returnValue } = await submit(server, TransactionBuilder.fromXDR(signedTxXdr, net.networkPassphrase));
      const id = Number(returnValue ? scValToNative(returnValue) : NaN);
      const uri = String(await readContract(server, net.networkPassphrase, nft, 'token_uri', [nativeToScVal(id, { type: 'u32' })]));
      const meta = JSON.parse(new TextDecoder().decode(b64(uri.slice(uri.indexOf(',') + 1)))) as { name: string; image: string };
      const owned = Number(await readContract(server, net.networkPassphrase, nft, 'balance', [Address.fromString(address).toScVal()]));
      setMinted({ id, name: meta.name, image: meta.image, owned });
      push(true, `${meta.name} minted into your vault, signed with ML-DSA-87. Your vault now holds ${owned} of them; it shows in STEQ's NFTs tab.`, `${EXPERT[net.network]}/tx/${hash}`);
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
          ML-DSA-87. Use testnet in STEQ to try it for free.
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
        {address && (
          <div className="flex flex-wrap gap-2 text-[13px]">
            {courier && (
              <button type="button" onClick={() => setTo(courier)} className={`rounded-full border px-3 py-1 ${to === courier ? 'border-ink bg-ink text-white' : 'border-black/15 text-soft hover:text-ink'}`}>
                Your courier
              </button>
            )}
            <button type="button" onClick={() => setTo(address)} className={`rounded-full border px-3 py-1 ${to === address ? 'border-ink bg-ink text-white' : 'border-black/15 text-soft hover:text-ink'}`}>
              Your vault (to itself)
            </button>
          </div>
        )}
        <input className={input} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-label="Amount in XLM" />
        <button className={btn} disabled={!address || !to || busy !== null} onClick={transfer}>
          Sign and submit
        </button>
        <p className="text-[13px] text-soft">
          The default recipient is your courier, your own G account that pays STEQ&apos;s fees, so the funds stay yours and you can watch both balances move. The result shows
          each balance before and after.
        </p>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-6">
        <h2 className="font-display text-lg font-semibold">4. Mint a free NFT (signTransaction)</h2>
        <p className="text-[14px] leading-relaxed text-soft">
          Mints a <b>STEQ Genesis</b> NFT into your vault, the same collection as the free mint in STEQ&apos;s NFTs tab, on testnet or mainnet. There is no mint price, no supply
          cap and no limit per vault. Only the network fee is paid, by your courier, and the contract has no owner and no way to collect money.
        </p>
        <button className={btn} onClick={mintTest} disabled={!address || busy !== null}>
          {busy === 'Mint' ? 'Waiting for STEQ…' : 'Free test mint'}
        </button>
        {minted && (
          <div className="flex items-center gap-4 rounded-xl border border-black/10 p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={minted.image} alt={minted.name} width={112} height={112} className="rounded-lg" />
            <div className="flex flex-col gap-1 text-[14px]">
              <span className="font-semibold">{minted.name}</span>
              <span className="text-soft">Artwork and metadata come straight from the contract&apos;s token_uri, fully on chain.</span>
            </div>
          </div>
        )}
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
