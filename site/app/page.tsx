import type { ReactNode } from 'react';
import { VerifierPanel } from '../components/VerifierPanel';

const STORE = 'https://chromewebstore.google.com/detail/coihgecnnlccfahoaheggkbjhjhmgnkn';
const VIDEO = 'https://youtu.be/QlAfvT8e6Pg';
const GITHUB = 'https://github.com/muammeryldrm42/STEQ-WALLET';
const EXPERT = 'https://stellar.expert/explorer/public';
const FACTORY = 'CC6L5TTRBTRTW3MZ4UDE7HSGZSIER7GWZJMGMWKXUWKFGTOZOYQFIUSA';
const VAULT_WASM = '7a025b2a2f548bd295f11eebbfa146abe23affd530c7957f50cc74798b97a58a';

// Real mainnet transactions from the smoke test (deployments/mainnet-smoke.json in the repo).
const MAINNET_TXS = [
  { label: 'Vault deployed through the factory', hash: '35ceecbe4d2e7e0926d2c7f242c5dc654d38a63bd27d9199add11d53d7793c81' },
  { label: '1 XLM sent with an ML-DSA-87 signature', hash: '562c56687ec0fa8a3406b91ee4909dfc60543fc122d258e0a10017f95659a41d' },
  { label: '0.5 XLM swapped to USDC on Soroswap', hash: '9131d4e74d0e0ac86528d69669e1bd5281aa10323dd8314cdf8863bc51369aa4' },
  { label: 'USDC swapped back to XLM', hash: '3373a84002a125f189c1c4a32a639fd19e70a3fea951952d58b764423a25f6a0' },
];

const short = (s: string, a = 8, b = 6) => `${s.slice(0, a)}…${s.slice(-b)}`;

function Logo({ size = 28 }: { size?: number }) {
  return <img src="/logo.svg" width={size} height={size} alt="" />;
}

function Pill({ href, children, dark = false }: { href: string; children: ReactNode; dark?: boolean }) {
  const external = href.startsWith('http');
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold transition-transform hover:-translate-y-0.5 ${
        dark ? 'bg-ink text-white hover:bg-black' : 'bg-accent text-night hover:bg-[#7ff0de]'
      }`}
    >
      {children}
    </a>
  );
}

function Nav() {
  const links = [
    ['How it works', '#how'],
    ['Swaps', '#swaps'],
    ['Security', '#security'],
    ['Mainnet', '#mainnet'],
    ['FAQ', '#faq'],
    ['Docs', '/docs'],
    ['dApp demo', '/demo'],
    ['Demo video', VIDEO],
  ];
  // a tablet held upright has no room for all of them in one row
  const onlyWide = ['Swaps', 'Mainnet', 'Demo video'];
  return (
    <header className="sticky top-0 z-30 border-b border-black/[0.07] bg-bg/85 backdrop-blur">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-6 sm:px-8">
        <a href="#top" className="flex items-center gap-2.5">
          <Logo size={28} />
          <span className="font-display text-lg font-bold tracking-[0.06em]">STEQ</span>
        </a>
        <ul className="hidden flex-1 items-center gap-5 pl-6 whitespace-nowrap md:flex xl:gap-7">
          {links.map(([label, href]) => (
            <li key={href} className={onlyWide.includes(label) ? 'hidden lg:block' : ''}>
              <a href={href} {...(href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})} className="text-[15px] font-medium text-soft hover:text-ink">
                {label}
              </a>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-3">
          <a href={GITHUB} target="_blank" rel="noreferrer" className="hidden text-[15px] font-medium text-soft hover:text-ink sm:block">
            GitHub
          </a>
          <a href="#install" className="inline-flex h-10 items-center rounded-lg bg-ink px-4 text-[14px] font-semibold text-white hover:bg-black">
            Get STEQ
          </a>
        </div>
      </nav>
    </header>
  );
}

function Hero() {
  const stats = [
    ['ML-DSA-87', '4,627-byte post-quantum signatures'],
    ['Mainnet', 'factory live since Dec 2026'],
    ['0 servers', 'keys stay in your browser'],
  ];
  return (
    <section id="top" className="bg-graph relative border-b border-black/[0.07]">
      <div className="mx-auto grid max-w-7xl items-center gap-14 px-6 pt-16 pb-20 sm:px-8 lg:grid-cols-[1fr_1.02fr] lg:pt-24 lg:pb-28">
        <div className="flex flex-col gap-7">
          <span className="w-fit rounded-md border border-accent-deep/25 bg-white px-2.5 py-1 font-mono text-[12.5px] text-accent-deep">
            Stellar Protocol 30 · NIST FIPS 204
          </span>
          <h1 className="isolate font-display text-[46px] leading-[1.0] font-semibold tracking-tight sm:text-[68px]">
            Quantum-safe money on <span className="relative whitespace-nowrap">Stellar<span aria-hidden="true" className="absolute inset-x-0 bottom-1 -z-10 h-4 bg-accent/70 sm:h-5" /></span>.
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-soft">
            STEQ is a Chrome wallet whose funds live in a Soroban vault that only accepts ML-DSA-87 signatures. Stellar checks every one on chain. Send, swap and receive like you always do.
          </p>
          <div className="flex flex-wrap gap-3">
            <a href="#install" className="inline-flex h-12 items-center rounded-xl bg-ink px-6 text-[15px] font-semibold text-white hover:bg-black">
              Get the extension
            </a>
            <a href={GITHUB} target="_blank" rel="noreferrer" className="inline-flex h-12 items-center rounded-xl border border-black/15 bg-white px-6 text-[15px] font-semibold hover:border-black/30">
              Read the code
            </a>
          </div>
          <dl className="mt-2 grid max-w-xl grid-cols-3 gap-4 border-t border-black/10 pt-6">
            {stats.map(([a, b]) => (
              <div key={a} className="flex flex-col gap-1">
                <dt className="font-display text-xl font-semibold">{a}</dt>
                <dd className="text-[13px] leading-snug text-mute">{b}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex flex-col gap-3">
          <VerifierPanel />
          <p className="px-1 text-[12.5px] text-mute">
            Illustration of the vault&apos;s check. The signature shown is the real ML-DSA-87 test vector the contract verifies in its tests.
          </p>
        </div>
      </div>
    </section>
  );
}

function SectionHead({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <span className="text-sm font-semibold tracking-wide text-accent-deep uppercase">{eyebrow}</span>
      <h2 className="font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-6xl">{title}</h2>
      {children && <p className="text-lg leading-relaxed text-soft">{children}</p>}
    </div>
  );
}

function Shot({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  return (
    <img src={src} alt={alt} loading="lazy" className={`rounded-[22px] border border-black/10 shadow-[0_30px_80px_-30px_rgba(7,9,12,0.55)] ${className}`} />
  );
}

function Why() {
  const items = [
    ['Ed25519 is not quantum-safe', 'Every classic Stellar account is an Ed25519 key. A large enough quantum computer running Shor’s algorithm can recover it from the public key.'],
    ['Public keys are already on chain', 'On Stellar a G... address is the public key itself, so every classic account is exposed from the day it is created. Funds sitting there today are the target of tomorrow.'],
    ['STEQ moves funds behind a lattice', 'ML-DSA-87 (NIST FIPS 204) is a lattice-based signature built to resist quantum attacks. Stellar verifies it on chain since Protocol 30.'],
  ];
  return (
    <section className="mx-auto max-w-7xl px-6 py-28 sm:px-8">
      <SectionHead eyebrow="Why now" title="Harvest now, steal later" />
      <div className="mt-14 grid gap-5 md:grid-cols-3">
        {items.map(([t, d], i) => (
          <div key={t} className="flex flex-col gap-4 rounded-3xl bg-white p-7">
            <span className="font-display text-sm font-semibold text-mute">0{i + 1}</span>
            <h3 className="font-display text-2xl font-semibold tracking-tight">{t}</h3>
            <p className="leading-relaxed text-soft">{d}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function How() {
  return (
    <section id="how" className="px-3 sm:px-5">
      <div className="mx-auto overflow-hidden rounded-[28px] bg-night px-6 py-24 text-white sm:rounded-[36px] sm:px-12">
        <div className="mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
          <div className="flex flex-col gap-10">
            <div className="flex flex-col gap-4">
              <span className="text-sm font-semibold tracking-wide text-accent uppercase">How it works</span>
              <h2 className="font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-6xl">A vault and a courier</h2>
              <p className="text-lg leading-relaxed text-white/70">
                Stellar transactions still need an Ed25519 signature to pay fees, so STEQ splits your wallet in two. The money lives in the vault. The courier only carries signed messages.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-3 rounded-3xl border border-accent/40 bg-accent/10 p-6">
                <span className="font-display text-xl font-semibold text-accent">Vault · C…</span>
                <ul className="flex flex-col gap-2 text-[15px] text-white/80">
                  <li>Soroban smart account</li>
                  <li>Only accepts ML-DSA-87 signatures</li>
                  <li>Holds your funds</li>
                  <li>No admin, no backdoor</li>
                </ul>
              </div>
              <div className="flex flex-col gap-3 rounded-3xl border border-white/15 bg-white/5 p-6">
                <span className="font-display text-xl font-semibold">Courier · G…</span>
                <ul className="flex flex-col gap-2 text-[15px] text-white/80">
                  <li>Plain Stellar account</li>
                  <li>Pays network fees</li>
                  <li>Receives exchange deposits</li>
                  <li>Cannot move vault funds</li>
                </ul>
              </div>
            </div>
            <p className="text-[15px] leading-relaxed text-white/60">
              If a quantum computer breaks the courier key, the attacker gets the fee money on it and nothing else. Rotate to a new courier in Settings; the vault address never changes.
            </p>
          </div>
          <div className="flex justify-center gap-5">
            <Shot src="/shots/panel-home.png" alt="STEQ side panel showing the total balance of vault and courier" className="hidden w-[46%] max-w-[300px] translate-y-10 sm:block" />
            <Shot src="/shots/panel-vault.png" alt="STEQ side panel showing the vault balance with the ML-DSA-87 badge" className="w-[70%] max-w-[300px] sm:w-[46%]" />
          </div>
        </div>
      </div>
    </section>
  );
}

function Swaps() {
  const points = [
    ['One signature covers it all', 'The vault signs the router call and the token transfer into the pool, with the exact amount, route, minimum output and deadline.'],
    ['Output goes straight to the vault', 'Swapped tokens land in the vault. They never pass through the Ed25519 courier.'],
    ['Slippage enforced on chain', '0.5% by default, up to 5%. If the price moves further, the swap fails instead of filling badly.'],
    ['Checked against an oracle', 'On mainnet the pool price is compared with the median of Reflector, RedStone and Chainlink before you sign.'],
  ];
  return (
    <section id="swaps" className="mx-auto grid max-w-7xl items-center gap-16 px-6 py-28 sm:px-8 lg:grid-cols-[1fr_1.05fr]">
      <div className="order-2 flex justify-center lg:order-1">
        <Shot src="/shots/panel-swap.png" alt="STEQ swap review showing rate, price impact and the decoded authorization" className="w-[78%] max-w-[340px]" />
      </div>
      <div className="order-1 flex flex-col gap-10 lg:order-2">
        <SectionHead eyebrow="Swaps" title="Quantum-resistant swaps">
          Trade on Soroswap, Aquarius, SushiSwap v3 and Curve straight from your vault, at whichever pays most. Every swap is authorized by the same post-quantum signature as a transfer.
        </SectionHead>
        <div className="grid gap-6 sm:grid-cols-2">
          {points.map(([t, d]) => (
            <div key={t} className="flex flex-col gap-2">
              <h3 className="font-display text-lg font-semibold">{t}</h3>
              <p className="text-[15px] leading-relaxed text-soft">{d}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Features() {
  const items = [
    ['Bring your old wallet', 'Freighter (now Varial) or any other Stellar wallet that gave you 12 or 24 words. Enter them: your old G address becomes the courier, and one tap moves its XLM and every token STEQ lists into a quantum-safe vault.'],
    ['What you see is what you sign', 'The review screen is decoded from the transaction itself, not from the form you filled in.'],
    ['NFT marketplace', 'Buy and sell NFTs from your vault for XLM or USDC. Listings sit in an escrow contract with no fees and no admin.'],
    ['Liquidity from the vault', 'Put two tokens into an Aquarius pool, stable, volatile or concentrated, take them out again and claim fees and rewards. Every pool has price, volume and liquidity charts.'],
    ['Token launchpad', 'Launch a fixed-supply token in one transaction and trade it from your vault. Graduation to STEQ DEX is proven on testnet; no token has graduated on mainnet yet.'],
    ['Multiple accounts', 'Create accounts from one seed or import another, each with its own vault and courier.'],
    ['Move funds', 'Choose exactly how much goes from the courier to the vault, or back to top up fees.'],
    ['Total or vault view', 'See vault plus courier at a glance, or only the quantum-safe part with one tap.'],
    ['To and from exchanges', 'Deposit to the courier, then move it into the vault. Send with the memo your exchange gives you; STEQ asks for it when an address looks like it needs one.'],
    ['Locked down', 'Argon2id and AES-256-GCM at rest, auto-lock, no remote code, keys never leave the background worker.'],
  ];
  return (
    <section className="mx-auto max-w-7xl px-6 pb-28 sm:px-8">
      <div className="grid items-start gap-14 lg:grid-cols-[1fr_1.1fr]">
        <div className="flex flex-col gap-10">
          <SectionHead eyebrow="The wallet" title="Everything you expect, quantum-safe" />
          <Shot src="/shots/panel-send.png" alt="STEQ send review with a first-time recipient warning" className="hidden w-[70%] max-w-[300px] lg:block" />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {items.map(([t, d]) => (
            <div key={t} className="flex flex-col gap-3 rounded-3xl bg-white p-6">
              <h3 className="font-display text-xl font-semibold tracking-tight">{t}</h3>
              <p className="text-[15px] leading-relaxed text-soft">{d}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Security() {
  const items = [
    ['Non-custodial', 'Your recovery words and keys stay in your browser. Nobody else can move your funds, and nobody can recover them for you.'],
    ['No server', 'STEQ talks only to public Stellar RPC nodes. There is no STEQ backend that sees your keys.'],
    ['Open source', 'Contracts, extension and scripts are on GitHub. The deployed contract code matches the repository byte for byte.'],
    ['Honest about limits', 'The contracts have not been audited yet. Use small amounts on mainnet.'],
  ];
  return (
    <section id="security" className="px-3 sm:px-5">
      <div className="mx-auto rounded-[28px] bg-white px-6 py-24 sm:rounded-[36px] sm:px-12">
        <div className="mx-auto max-w-7xl">
          <SectionHead eyebrow="Security" title="Controlled by you" />
          <div className="mt-14 grid gap-8 md:grid-cols-2 lg:grid-cols-4">
            {items.map(([t, d]) => (
              <div key={t} className="flex flex-col gap-3 border-t border-line pt-6">
                <h3 className="font-display text-xl font-semibold">{t}</h3>
                <p className="text-[15px] leading-relaxed text-soft">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Mainnet() {
  return (
    <section id="mainnet" className="mx-auto max-w-7xl px-6 py-28 sm:px-8">
      <SectionHead eyebrow="Live on mainnet" title="Don’t trust, verify">
        The factory is deployed on Stellar mainnet. Every step below is a real transaction you can open on the explorer.
      </SectionHead>
      <div className="mt-12 grid gap-5 lg:grid-cols-[1fr_1.3fr]">
        <div className="flex flex-col gap-5 rounded-3xl bg-night p-7 text-white">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-white/55">Factory contract</span>
            <a href={`${EXPERT}/contract/${FACTORY}`} target="_blank" rel="noreferrer" className="font-mono text-[13px] break-all text-accent hover:underline">
              {FACTORY}
            </a>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-white/55">Vault wasm hash (same as the repo)</span>
            <span className="font-mono text-[13px] break-all text-white/85">{VAULT_WASM}</span>
          </div>
          <dl className="grid grid-cols-2 gap-4 border-t border-white/10 pt-5">
            <div>
              <dt className="text-sm text-white/55">ML-DSA-87 check</dt>
              <dd className="font-display text-2xl font-semibold">~4.8M</dd>
              <dd className="text-sm text-white/55">CPU instructions per transfer</dd>
            </div>
            <div>
              <dt className="text-sm text-white/55">Swap fee on mainnet</dt>
              <dd className="font-display text-2xl font-semibold">~0.004 XLM</dd>
              <dd className="text-sm text-white/55">~0.04 for the first swap into a token</dd>
            </div>
          </dl>
        </div>
        <ul className="flex flex-col divide-y divide-line rounded-3xl bg-white">
          {MAINNET_TXS.map((t) => (
            <li key={t.hash}>
              <a href={`${EXPERT}/tx/${t.hash}`} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-4 px-6 py-5 hover:bg-black/[0.02]">
                <span className="font-medium">{t.label}</span>
                <span className="shrink-0 font-mono text-[13px] text-accent-deep">{short(t.hash)} ↗</span>
              </a>
            </li>
          ))}
          <li className="px-6 py-5 text-[15px] text-soft">Replaying the signed authorization was refused by the network: Error(Auth, ExistingValue).</li>
        </ul>
      </div>
    </section>
  );
}

function Install() {
  const steps = [
    ['Add to Chrome', 'Install STEQ Wallet from the Chrome Web Store. Prefer the source? Build it from GitHub and load it unpacked.'],
    ['Open STEQ', 'Click the STEQ icon in the toolbar: the wallet opens in the side panel.'],
    ['Create your vault', 'Write down your 24 words, fund the courier, and create your quantum-safe vault.'],
  ];
  return (
    <section id="install" className="px-3 sm:px-5">
      <div className="relative isolate overflow-hidden rounded-[28px] bg-night px-6 py-24 text-white sm:rounded-[36px] sm:px-12">
        <div className="mx-auto grid max-w-7xl items-center gap-14 lg:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-8">
            <div className="flex flex-col gap-4">
              <span className="text-sm font-semibold tracking-wide text-accent uppercase">Get STEQ</span>
              <h2 className="font-display text-4xl leading-[1.05] font-semibold tracking-tight sm:text-6xl">Install in three steps</h2>
              <p className="text-lg text-white/70">STEQ Wallet is on the Chrome Web Store. The code is open on GitHub.</p>
            </div>
            <ol className="flex flex-col gap-5">
              {steps.map(([t, d], i) => (
                <li key={t} className="flex gap-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent font-display font-semibold text-night">{i + 1}</span>
                  <div className="flex flex-col gap-1">
                    <span className="font-display text-lg font-semibold">{t}</span>
                    <span className="text-[15px] leading-relaxed text-white/70">{d}</span>
                  </div>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-3">
              <Pill href={STORE}>Add to Chrome</Pill>
              <Pill href={GITHUB}>Source on GitHub</Pill>
            </div>
          </div>
          <Shot src="/shots/desktop-home.png" alt="STEQ full-page view in a browser tab" className="w-full" />
        </div>
      </div>
    </section>
  );
}

function Faq() {
  const qa = [
    ['What happens if a quantum computer breaks the courier?', 'The attacker gets the courier key and the fee XLM on it. Your vault only accepts ML-DSA-87 signatures, and the courier key cannot produce one, so the vault is untouched. Rotate to a new courier in Settings.'],
    ['Can someone get my 24 words from the courier key?', 'No. Keys are derived one way from your seed with SLIP-10 and HKDF. Going back would mean reversing SHA-2 based functions, which quantum computers cannot do in practice.'],
    ['What if I lose my 24 words?', 'Nobody can recover them, not even us. STEQ has no server and never sees your keys. Keep them offline.'],
    ['Why can exchanges not send to my vault directly?', 'Most exchanges only withdraw to classic G addresses. Send to your courier, then use Move funds to put it in the vault.'],
    ['Can I send to an exchange?', 'Yes, with its memo. A contract payment cannot carry one, so your vault pays your courier with an ML-DSA-87 signature, and the courier pays it on with the memo a few seconds later. If that stops halfway, you can finish it or take it back.'],
    ['Is it audited?', 'Not yet. The contracts are small and heavily tested, but use small amounts on mainnet until an audit is done.'],
    ['What if I do not use my vault for months?', 'Stellar archives unused contract state but never deletes it, and since Protocol 23 the next transaction restores archived entries automatically. We tested this with an archived vault balance; a vault contract left unused long enough to be archived itself (three to six months) has not been tested yet.'],
  ];
  return (
    <section id="faq" className="mx-auto max-w-4xl px-6 py-28 sm:px-8">
      <SectionHead eyebrow="FAQ" title="Questions" />
      <div className="mt-12 flex flex-col divide-y divide-line rounded-3xl bg-white">
        {qa.map(([q, a]) => (
          <details key={q} className="group px-6 py-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-lg font-semibold">
              {q}
              <span aria-hidden="true" className="text-2xl text-mute transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <p className="pt-3 leading-relaxed text-soft">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 border-t border-line px-6 py-10 text-sm text-mute sm:flex-row sm:px-8">
      <span className="flex items-center gap-2.5">
        <Logo size={22} />
        <span className="font-display font-bold tracking-[0.06em] text-ink">STEQ</span>
        <span>Built for Stellar Hacks: Full Orbit</span>
      </span>
      <span className="flex gap-5">
        <a href={GITHUB} target="_blank" rel="noreferrer" className="hover:text-ink">
          GitHub
        </a>
        <a href={`${EXPERT}/contract/${FACTORY}`} target="_blank" rel="noreferrer" className="hover:text-ink">
          Mainnet contract
        </a>
        <a href="/docs" className="hover:text-ink">
          Docs
        </a>
        <a href="/privacy" className="hover:text-ink">
          Privacy
        </a>
        <span>MIT license</span>
      </span>
    </footer>
  );
}

export default function Page() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Why />
        <How />
        <Swaps />
        <Features />
        <Security />
        <Mainnet />
        <Install />
        <Faq />
      </main>
      <Footer />
    </>
  );
}
