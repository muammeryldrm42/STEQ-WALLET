import { useEffect, useMemo, useState } from 'react';
import { call, type LaunchAction, type LaunchData, type LaunchDetail, type LaunchInfo, type LaunchPool, type MarketPreview } from '../../lib/messages';
import { amountText, Button, Card, ErrorNote, Field, inputClass, short, ShieldBadge, Spinner, TxLink, usd, WarnNote } from '../components';
import { resolve } from './Nfts';
import { autoInterval, buildCandles, candleSlots, CANDLE_INTERVALS, MAX_CANDLE_SLOTS } from '../../../../core/candles.mjs';

type View = { kind: 'explore' } | { kind: 'create' } | { kind: 'mine' } | { kind: 'dev' } | { kind: 'pools' } | { kind: 'token'; token: string };
type Sort = 'new' | 'bonded' | 'mcap' | 'volume';

const qText = (n: number, code: string) => `${n.toLocaleString('en-US', { maximumSignificantDigits: n >= 100 ? undefined : 4, maximumFractionDigits: n >= 100 ? 0 : undefined })} ${code}`;
/** Dollars the way traders read them: $3.2K, $27.4K, $1.2M. */
export function usdCompact(n: number) {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return usd(n) ?? `$${n.toFixed(2)}`;
}
// in dollars wherever the quote asset's price is known, otherwise in the quote asset
const value = (p: LaunchPool) => (p.mcapUsd !== null ? usdCompact(p.mcapUsd) : qText(p.mcapQuote, p.quoteCode));
const priceSig = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 4 });

/** How far a token is to graduation, or that it trades on the STEQ DEX. */
function BondedBar({ pool, big = false }: { pool: LaunchPool; big?: boolean }) {
  if (pool.graduated)
    return (
      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="rounded-full bg-good/15 px-2 py-0.5 font-semibold text-good">STEQ DEX</span>
        <span className="text-mute">graduated · liquidity locked forever</span>
      </div>
    );
  const pct = Math.min(100, pool.bonded * 100);
  return (
    <div className="flex flex-col gap-1" title={`Graduates to the STEQ DEX at ${amountText(pool.lineQuote)} ${pool.quoteCode} of real liquidity`}>
      <div className="flex justify-between text-[11.5px] text-mute">
        <span>{pct.toLocaleString('en-US', { maximumFractionDigits: pct < 10 ? 1 : 0 })}% bonded</span>
        {big && (
          <span>
            {amountText(pool.liquidityQuote)} / {amountText(pool.lineQuote)} {pool.quoteCode} to graduate
          </span>
        )}
      </div>
      <div className={`${big ? 'h-2.5' : 'h-1.5'} w-full overflow-hidden rounded-full bg-card2`}>
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(pct, 1)}%` }} />
      </div>
    </div>
  );
}

/** A 7-decimal amount ("12.5") in units, or 0n if it does not parse. */
function toUnits(text: string): bigint {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!m) return 0n;
  return BigInt(m[1] || '0') * 10_000_000n + BigInt(((m[2] ?? '') + '0000000').slice(0, 7));
}
/** Units back to a plain decimal string with no trailing zeros. */
function fromUnits(u: bigint): string {
  const whole = u / 10_000_000n;
  const frac = (u % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** 25% / 50% / 75% / 100% of what the vault holds. */
function PercentChoice({ units, active, onPick }: { units: bigint; active: number | null; onPick: (pct: number, units: bigint) => void }) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      {[25, 50, 75, 100].map((pct) => (
        <button
          key={pct}
          type="button"
          disabled={units <= 0n}
          onClick={() => onPick(pct, pct === 100 ? units : (units * BigInt(pct)) / 100n)}
          className={`rounded-lg border py-1.5 text-xs font-semibold disabled:opacity-40 ${active === pct ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute hover:border-faint hover:text-ink'}`}
        >
          {pct}%
        </button>
      ))}
    </div>
  );
}

/** Slippage presets 0.5% / 1% / 3% and a custom value, up to 5%. */
function SlippageChoice({ bps, onChange }: { bps: number; onChange: (bps: number) => void }) {
  const presets = [50, 100, 300];
  const [custom, setCustom] = useState(presets.includes(bps) ? '' : String(bps / 100));
  const [bad, setBad] = useState<string | null>(null);
  const apply = (text: string) => {
    setCustom(text);
    const pct = Number(text.replace(',', '.'));
    if (!text) return setBad(null);
    if (!Number.isFinite(pct) || pct <= 0) return setBad('enter a percentage above 0');
    if (pct > 5) return setBad('maximum is 5%');
    setBad(null);
    onChange(Math.round(pct * 100));
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5 text-xs">
        <span className="mr-auto text-mute">Max slippage</span>
        {presets.map((b) => (
          <button
            key={b}
            type="button"
            onClick={() => (setCustom(''), setBad(null), onChange(b))}
            className={`rounded-full px-2.5 py-1 ${bps === b && !custom ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`}
          >
            {b / 100}%
          </button>
        ))}
        <span className={`flex w-[72px] items-center rounded-full border px-2 py-0.5 ${custom ? 'border-accent' : 'border-line'}`}>
          <input aria-label="Custom slippage in percent" className="w-full bg-transparent text-right outline-none" inputMode="decimal" placeholder="Custom" value={custom} onChange={(e) => apply(e.target.value)} />
          <span className="pl-0.5 text-mute">%</span>
        </span>
      </div>
      {bad && <span className="text-right text-xs text-bad">{bad}</span>}
      {!bad && bps > 100 && <span className="text-right text-xs text-warn">You may get up to {bps / 100}% less than quoted.</span>}
    </div>
  );
}
function ago(unix: number) {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - unix);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Token image from its link, or its first letters on a colour picked from the address. */
function TokenAvatar({ pool, size = 44 }: { pool: Pick<LaunchPool, 'image' | 'symbol' | 'token'> & { logo?: string | null }; size?: number }) {
  const [broken, setBroken] = useState(false);
  const src = pool.logo ?? resolve(pool.image);
  if (src && !broken)
    return <img src={src} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="shrink-0 rounded-xl bg-bg object-cover" style={{ width: size, height: size }} />;
  const hue = [...pool.token].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
  return (
    <span className="flex shrink-0 items-center justify-center rounded-xl font-display font-bold text-bg" style={{ width: size, height: size, background: `hsl(${hue} 65% 62%)`, fontSize: size * 0.32 }}>
      {pool.symbol.slice(0, 3)}
    </span>
  );
}

const LOGO_MAX = 8_192;
// Stellar charges for every byte kept on chain (about 1 XLM per KB on mainnet), so aim small.
const LOGO_TARGET = 2_600;
/**
 * Turns a picked image into the on-chain logo: centre-cropped to a square, 96 x 96,
 * WebP, lowering the quality until it is about 2.5 KB (never above the contract's limit).
 */
async function makeLogo(file: File): Promise<{ b64: string; uri: string; size: number }> {
  if (file.size > 15 * 1024 * 1024) throw new Error('that image is too large');
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 96, 96);
  const qs = [0.92, 0.85, 0.75, 0.65, 0.5, 0.35, 0.2];
  for (const q of qs) {
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/webp', q));
    if (!blob || blob.type !== 'image/webp') break;
    if (blob.size <= LOGO_TARGET || (q === qs[qs.length - 1] && blob.size <= LOGO_MAX)) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      const b64 = btoa(bin);
      return { b64, uri: `data:image/webp;base64,${b64}`, size: bytes.length };
    }
  }
  throw new Error('could not make this image small enough; try a simpler one');
}

function LogoPicker({ logo, onChange }: { logo: { uri: string; size: number } | null; onChange: (l: { b64: string; uri: string; size: number } | null) => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-mute">Logo (optional)</span>
      <div className="flex items-center gap-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-line2 bg-card2 px-4 text-sm font-semibold text-ink hover:border-faint">
          {logo ? 'Change image' : 'Choose an image'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setError(null);
              makeLogo(f).then(onChange, (err: Error) => setError(err.message));
            }}
          />
        </label>
        {logo && (
          <>
            <img src={logo.uri} alt="" width={44} height={44} className="rounded-xl" />
            <span className="text-xs text-mute">{(logo.size / 1024).toFixed(1)} KB</span>
            <button type="button" className="text-xs text-mute hover:text-ink" onClick={() => onChange(null)}>
              Remove
            </button>
          </>
        )}
      </div>
      <span className="text-xs text-mute">Cropped to a square and stored on chain as a 96×96 image (about 2.5 KB, roughly 2.5 XLM of storage on mainnet). It can never be changed after the launch.</span>
      <ErrorNote error={error} />
    </div>
  );
}

export function Launchpad({ explorer, network }: { explorer: string; network: string }) {
  const [data, setData] = useState<LaunchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'explore' });
  const [poolTab, setPoolTab] = useState<'all' | 'mine'>('all');
  const [sort, setSort] = useState<Sort>('new');
  const [q, setQ] = useState('');
  const [showSpam, setShowSpam] = useState(false);

  const load = () =>
    call<LaunchData>({ type: 'launchpad' }).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    setData(null);
    void load();
  }, [network]);

  if (error)
    return (
      <div className="flex flex-col items-center gap-3 py-16">
        <ErrorNote error={error} />
        <Button variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  if (!data)
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-mute">
        <Spinner />
        <span>Reading pools from the ledger…</span>
      </div>
    );
  if (!data.launchpad) return <p className="py-16 text-center text-mute">The launchpad is not deployed on {network} yet.</p>;

  const needle = q.trim().toLowerCase();
  const visible = data.pools.filter(
    (p) => (showSpam || !p.spam) && (!needle || p.name.toLowerCase().includes(needle) || p.symbol.toLowerCase().includes(needle) || p.token.toLowerCase() === needle || p.creator.toLowerCase() === needle),
  );
  // "near graduation": still on the curve, the most bonded first; graduated ones after
  const nearness = (p: LaunchPool) => (p.graduated ? -1 : p.bonded);
  const sorted = [...visible].sort((a, b) =>
    sort === 'new'
      ? b.index - a.index
      : sort === 'bonded'
        ? nearness(b) - nearness(a)
        : sort === 'mcap'
          ? (b.mcapUsd ?? 0) - (a.mcapUsd ?? 0)
          : (b.quoteUsd ?? 0) * Number(b.volumeQuote) - (a.quoteUsd ?? 0) * Number(a.volumeQuote),
  );
  const dexPools = data.pools.filter((p) => p.graduated && p.pair);
  // pairs this vault added liquidity to
  const myPositions = dexPools.filter((p) => Number(p.pair!.myShares) > 0);
  // tokens this vault holds, and tokens this vault launched (its dev tokens)
  const mine = data.pools.filter((p) => Number(p.holdingUnits) > 0);
  const devTokens = data.pools.filter((p) => p.mine).sort((a, b) => b.index - a.index);
  const spamCount = data.pools.filter((p) => p.spam).length;
  const done = () => {
    void load();
  };

  return (
    <div className="flex flex-col gap-7">
      <nav className="flex flex-wrap items-center gap-2">
        {(
          [
            ['explore', 'Explore'],
            ['create', 'Launch a token'],
            ['mine', 'Your tokens'],
            ['dev', 'Dev tokens'],
            ['pools', 'STEQ DEX pools'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setView({ kind: k })}
            className={`rounded-full px-4 py-2 text-sm ${view.kind === k ? 'bg-ink font-semibold text-bg' : 'border border-line text-soft hover:text-ink'}`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-xs text-mute">
          Locked liquidity · graduates to the STEQ DEX · contract{' '}
          <a className="font-mono hover:underline" href={`${explorer}/contract/${data.launchpad}`} target="_blank" rel="noreferrer">
            {short(data.launchpad, 6, 6)}
          </a>
        </span>
      </nav>

      {view.kind === 'explore' && (
        <>
          <section className="grid gap-4 rounded-2xl border border-accent/30 bg-accent/5 p-5 md:grid-cols-[1fr_auto] md:items-center">
            <div className="flex flex-col gap-1.5">
              <h2 className="font-display text-2xl font-semibold">Launch a token from a quantum-safe vault</h2>
              <p className="max-w-2xl text-[13.5px] leading-relaxed text-soft">
                A fixed supply of 1,000,000,000 with no mint and no admin, in its own pool (XLM, USDC, EURC or USDT0) that can never be withdrawn. Every token starts at a $3,200 market value. When its curve holds three times its starting liquidity in real money, it graduates to the STEQ DEX in the same trade: that liquidity is locked forever and anyone can add more. Every launch and every trade from STEQ is signed by your vault with ML-DSA-87, and dev fees land straight in your vault.
              </p>
            </div>
            <Button onClick={() => setView({ kind: 'create' })}>Launch a token</Button>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold">Tokens</h2>
              <input
                className={`${inputClass} mr-auto h-9 max-w-xs text-[13px]`}
                placeholder="Search name, symbol or address"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search tokens"
              />
              {(
                [
                  ['new', 'Newest'],
                  ['bonded', 'Near graduation'],
                  ['mcap', 'Market value'],
                  ['volume', 'Volume'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" onClick={() => setSort(k)} className={`rounded-full px-3 py-1.5 text-xs ${sort === k ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`}>
                  {label}
                </button>
              ))}
            </div>
            {sorted.length === 0 ? (
              <Card className="p-8 text-center text-[13.5px] text-mute">{needle ? 'No token matches your search.' : 'No tokens launched yet. Be the first.'}</Card>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {sorted.map((p) => (
                  <PoolCard key={p.token} pool={p} onOpen={() => setView({ kind: 'token', token: p.token })} />
                ))}
              </div>
            )}
            {spamCount > 0 && (
              <button type="button" className="self-start text-xs text-mute hover:text-ink" onClick={() => setShowSpam((v) => !v)}>
                {showSpam ? 'Hide' : 'Show'} {spamCount} suspicious token{spamCount === 1 ? '' : 's'} (lookalike tickers)
              </button>
            )}
          </section>
        </>
      )}

      {view.kind === 'mine' && (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-xl font-semibold">Tokens you hold</h2>
          {mine.length === 0 ? (
            <Card className="p-8 text-center text-[13.5px] text-mute">You do not hold any launchpad tokens yet.</Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {mine.map((p) => (
                <PoolCard key={p.token} pool={p} onOpen={() => setView({ kind: 'token', token: p.token })} />
              ))}
            </div>
          )}
        </section>
      )}

      {view.kind === 'dev' && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-xl font-semibold">Tokens you launched</h2>
            <p className="text-[13px] text-soft">You are the dev of these tokens. Open one to claim its dev fees or redirect them.</p>
          </div>
          {devTokens.length === 0 ? (
            <Card className="flex flex-col items-center gap-3 p-8 text-center text-[13.5px] text-mute">
              You have not launched a token yet.
              <Button variant="secondary" onClick={() => setView({ kind: 'create' })}>
                Launch a token
              </Button>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {devTokens.map((p) => (
                <div key={p.token} className="flex flex-col gap-1.5">
                  <PoolCard pool={p} onOpen={() => setView({ kind: 'token', token: p.token })} />
                  <div className="flex justify-between px-1 text-[12px]">
                    <span className="text-mute">
                      Dev fee {(p.creatorFeeBps / 100).toFixed(2)}%{p.feeTo ? ` · redirected to ${short(p.feeTo)}` : ''}
                    </span>
                    <span className={Number(p.devFeesQuote) > 0 ? 'font-semibold text-good' : 'text-mute'}>
                      {Number(p.devFeesQuote) > 0 ? `${amountText(p.devFeesQuote)} ${p.quoteCode} to claim` : 'nothing to claim'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {view.kind === 'pools' && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-xl font-semibold">STEQ DEX pools</h2>
            <p className="max-w-3xl text-[13px] text-soft">
              Graduated tokens trade here, against real liquidity only. The liquidity a token graduates with belongs to nobody and is locked forever. Anyone can add more and take out only their own share; the 0.3% pool fee
              stays in the pool, so liquidity providers earn it.
            </p>
          </div>
          <div className="flex gap-1 self-start rounded-xl bg-bg p-1">
            {(
              [
                ['all', 'All pools'],
                ['mine', `Your liquidity${myPositions.length ? ` (${myPositions.length})` : ''}`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPoolTab(k)}
                className={`rounded-lg px-3.5 py-1.5 text-[13px] font-semibold ${poolTab === k ? 'bg-card2 text-ink' : 'text-mute hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {poolTab === 'mine' ? (
            myPositions.length === 0 ? (
              <Card className="p-8 text-center text-[13.5px] text-mute">
                You have no liquidity in a STEQ DEX pool yet. Open a graduated token and use its Liquidity panel to add some.
              </Card>
            ) : (
              <Card className="overflow-x-auto p-0">
                <table className="w-full text-[13px]">
                  <thead className="text-left text-[11.5px] text-mute">
                    <tr>
                      <th className="px-4 py-2.5 font-normal">Pair</th>
                      <th className="font-normal">Your share</th>
                      <th className="font-normal">Your position</th>
                      <th className="font-normal">Value</th>
                      <th className="px-4 text-right font-normal" />
                    </tr>
                  </thead>
                  <tbody>
                    {myPositions.map((p) => {
                      const pr = p.pair!;
                      // the token half valued at the pair price, so the position is worth twice its quote half
                      const valueQuote = Number(pr.myQuote) * 2;
                      return (
                        <tr key={p.token} className="cursor-pointer border-t border-line hover:bg-card2/40" onClick={() => setView({ kind: 'token', token: p.token })}>
                          <td className="px-4 py-2.5">
                            <span className="flex items-center gap-2.5">
                              <TokenAvatar pool={p} size={28} />
                              <span className="font-semibold">
                                {p.symbol}/{p.quoteCode}
                              </span>
                            </span>
                          </td>
                          <td>{pr.myPct.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%</td>
                          <td>
                            {amountText(pr.myToken)} {p.symbol} + {amountText(pr.myQuote)} {p.quoteCode}
                          </td>
                          <td>{p.quoteUsd ? usdCompact(valueQuote * p.quoteUsd) : qText(valueQuote, p.quoteCode)}</td>
                          <td className="px-4 text-right">
                            <span className="text-[12.5px] font-semibold text-accent">Manage →</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )
          ) : dexPools.length === 0 ? (
            <Card className="p-8 text-center text-[13.5px] text-mute">No token has graduated yet. Tokens graduate once their curve holds three times its starting liquidity.</Card>
          ) : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full text-[13px]">
                <thead className="text-left text-[11.5px] text-mute">
                  <tr>
                    <th className="px-4 py-2.5 font-normal">Pair</th>
                    <th className="font-normal">Liquidity</th>
                    <th className="font-normal">Locked forever</th>
                    <th className="font-normal">Volume</th>
                    <th className="px-4 text-right font-normal">Your share</th>
                  </tr>
                </thead>
                <tbody>
                  {dexPools.map((p) => {
                    const tvlQuote = Number(p.pair!.quoteReserve) * 2;
                    return (
                      <tr key={p.token} className="cursor-pointer border-t border-line hover:bg-card2/40" onClick={() => setView({ kind: 'token', token: p.token })}>
                        <td className="px-4 py-2.5">
                          <span className="flex items-center gap-2.5">
                            <TokenAvatar pool={p} size={28} />
                            <span className="font-semibold">
                              {p.symbol}/{p.quoteCode}
                            </span>
                          </span>
                        </td>
                        <td>{p.quoteUsd ? usdCompact(tvlQuote * p.quoteUsd) : qText(tvlQuote, p.quoteCode)}</td>
                        <td>{p.pair!.lockedPct.toLocaleString('en-US', { maximumFractionDigits: 1 })}%</td>
                        <td>
                          {amountText(p.volumeQuote)} {p.quoteCode}
                        </td>
                        <td className="px-4 text-right">{Number(p.pair!.myShares) > 0 ? `${p.pair!.myPct.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%` : '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </section>
      )}

      {view.kind === 'create' && <CreateForm data={data} explorer={explorer} onDone={() => (done(), setView({ kind: 'dev' }))} />}

      {view.kind === 'token' && <TokenPage token={view.token} data={data} explorer={explorer} onBack={() => (done(), setView({ kind: 'explore' }))} onChanged={done} />}
    </div>
  );
}

function PoolCard({ pool, onOpen }: { pool: LaunchPool; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex flex-col gap-3 rounded-2xl border border-line bg-card p-4 text-left transition hover:border-faint">
      <div className="flex items-center gap-3">
        <TokenAvatar pool={pool} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[14.5px] font-semibold">{pool.name}</span>
          <span className="text-xs text-mute">
            {pool.symbol} · {ago(pool.createdAt)}
          </span>
        </div>
        {pool.mine && <span className="ml-auto rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-semibold text-accent">Yours</span>}
      </div>
      <div className="flex items-end justify-between gap-2">
        <div className="flex flex-col">
          <span className="text-[11px] text-mute">Market value</span>
          <span className="font-display text-lg font-semibold">{value(pool)}</span>
        </div>
        <div className="flex flex-col items-end text-[11.5px] text-mute">
          <span>{pool.trades} trades</span>
          <span>{amountText(pool.volumeQuote)} {pool.quoteCode} volume</span>
          <span>{pool.quoteCode} pool</span>
        </div>
      </div>
      <BondedBar pool={pool} />
      {pool.spam && <span className="text-[11.5px] text-warn">{pool.spam}</span>}
    </button>
  );
}

/** Review a launchpad action, then sign it with the vault. */
function useLaunchAction(onDone: () => void) {
  const [preview, setPreview] = useState<MarketPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const prepare = async (a: LaunchAction) => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await call<MarketPreview>({ type: 'prepareLaunch', ...a }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      setHash(await call<string>({ type: 'confirmLaunch', id: preview.id }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    setPreview(null);
    setHash(null);
    setError(null);
  };
  return { preview, setPreview, busy, error, hash, prepare, confirm, onDone, reset };
}

function Review({ act, explorer, done }: { act: ReturnType<typeof useLaunchAction>; explorer: string; done: string }) {
  if (act.hash)
    return (
      <div className="flex flex-col items-center gap-2 py-2 text-center">
        <p className="text-[14px] font-semibold text-good">{done} Your vault signed it with ML-DSA-87.</p>
        <TxLink explorer={explorer} hash={act.hash} />
        <Button className="mt-2 w-full" onClick={() => (act.reset(), act.onDone())}>
          Done
        </Button>
      </div>
    );
  const p = act.preview!;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-display text-base font-semibold">{p.title}</h3>
      <div className="flex flex-col gap-1.5 rounded-xl bg-bg p-3 text-[13px]">
        {p.details.map((d) => (
          <div key={d.label} className="flex justify-between gap-3">
            <span className="text-mute">{d.label}</span>
            <span className="text-right break-all text-soft">{d.value}</span>
          </div>
        ))}
        <span className="mt-1 text-xs text-mute">Maximum network fee (paid by courier): {p.feeXlm} XLM · usually lower</span>
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs text-mute">Your vault authorizes exactly</span>
          <ShieldBadge />
        </div>
        {p.calls.length === 0 && <span className="text-[12.5px] text-soft">Nothing: this transaction needs no signature from your vault. Only your courier signs, to pay the network fee.</span>}
        {p.calls.map((c, i) => (
          <code key={i} className="text-[12.5px] leading-relaxed break-all whitespace-pre-wrap text-soft">
            {c}
          </code>
        ))}
      </div>
      {p.warnings.map((w, i) => (
        <WarnNote key={i}>{w}</WarnNote>
      ))}
      <ErrorNote error={act.error} />
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => act.setPreview(null)} disabled={act.busy}>
          Back
        </Button>
        <Button className="flex-1" busy={act.busy} onClick={() => void act.confirm()}>
          Sign with the vault
        </Button>
      </div>
    </div>
  );
}

function CreateForm({ data, explorer, onDone }: { data: LaunchData; explorer: string; onDone: () => void }) {
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [logo, setLogo] = useState<{ b64: string; uri: string; size: number } | null>(null);
  const [fee, setFee] = useState(50);
  const [firstBuy, setFirstBuy] = useState('');
  const [quoteCode, setQuoteCode] = useState('XLM');
  const q = data.quotes.find((x) => x.code === quoteCode) ?? data.quotes[0];
  // the virtual reserve the launch will get: $3,200 of the quote asset at today's oracle price
  const virtualQ = q?.usd ? data.startUsd / q.usd : null;
  const [info, setInfo] = useState<LaunchInfo>({ description: '', website: '', x: '', telegram: '', other: '' });
  const [symState, setSymState] = useState<{ taken: string | null; reserved: boolean } | null>(null);
  useEffect(() => {
    setSymState(null);
    if (!symbol) return;
    const t = setTimeout(() => {
      call<{ taken: string | null; reserved: boolean }>({ type: 'launchSymbol', symbol }).then(setSymState, () => setSymState(null));
    }, 400);
    return () => clearTimeout(t);
  }, [symbol]);
  const symbolBlocked = Boolean(symState?.taken || symState?.reserved);
  // the dev's first buy may take at most 5% of the supply
  const maxFirst = virtualQ ? ((virtualQ * 0.05) / 0.95 / (1 - fee / 10_000 - 0.003)) * 0.995 : 0;
  const setI = (k: keyof LaunchInfo) => (e: { target: { value: string } }) => setInfo((i) => ({ ...i, [k]: e.target.value }));
  const act = useLaunchAction(onDone);
  const preview = { image: '', logo: logo?.uri ?? null, symbol: symbol.toUpperCase() || '?', token: name || 'new' };
  const est = useMemo(() => {
    const x = Number(firstBuy);
    if (!(x > 0)) return null;
    if (!(x > 0) || !virtualQ) return null;
    const net = x * (1 - fee / 10_000 - 0.003);
    return (1_000_000_000 * net) / (virtualQ + net);
  }, [firstBuy, fee, virtualQ]);
  const sig = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 4 });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Card className="p-6">
        {act.preview ? (
          <Review act={act} explorer={explorer} done="Launched." />
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void act.prepare({ action: 'launch', name, symbol, quote: quoteCode, feeBps: fee, firstBuy: firstBuy || '0', logo: logo?.b64, info });
            }}
          >
            <h2 className="font-display text-xl font-semibold">Launch a token</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <input className={inputClass} value={name} maxLength={32} placeholder="Quantum Cat" onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field
                label="Symbol"
                hint={
                  symState?.reserved ? (
                    <span className="text-bad">{symbol} is the symbol of a real asset: not allowed.</span>
                  ) : symState?.taken ? (
                    <span className="text-bad">
                      {symbol} was already launched ({short(symState.taken, 4, 4)}). Every symbol can be launched once: pick another.
                    </span>
                  ) : (
                    '1 to 12 letters A-Z or digits. Every symbol can be launched once.'
                  )
                }
              >
                <input className={inputClass} value={symbol} maxLength={12} placeholder="QCAT" onChange={(e) => setSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
              </Field>
            </div>
            <LogoPicker logo={logo} onChange={setLogo} />
            <Field label={`Description (optional) · ${info.description.length}/280`}>
              <textarea className={`${inputClass} h-20 py-2`} maxLength={280} value={info.description} placeholder="What is this token about?" onChange={setI('description')} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Website (optional)">
                <input className={inputClass} maxLength={120} value={info.website} placeholder="https://…" onChange={setI('website')} />
              </Field>
              <Field label="X (optional)">
                <input className={inputClass} maxLength={120} value={info.x} placeholder="@handle or https://x.com/…" onChange={setI('x')} />
              </Field>
              <Field label="Telegram (optional)">
                <input className={inputClass} maxLength={120} value={info.telegram} placeholder="@group or https://t.me/…" onChange={setI('telegram')} />
              </Field>
              <Field label="Other link (optional)">
                <input className={inputClass} maxLength={120} value={info.other} placeholder="https://…" onChange={setI('other')} />
              </Field>
            </div>
            <span className="-mt-2 text-xs text-mute">The description and links are stored on chain with the token, once. They can never be changed.</span>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-mute">Pool trades against</span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Quote asset">
                {data.quotes.map((x) => (
                  <button
                    key={x.code}
                    type="button"
                    role="radio"
                    aria-checked={quoteCode === x.code}
                    disabled={!x.usd}
                    onClick={() => setQuoteCode(x.code)}
                    className={`rounded-full px-3.5 py-1.5 text-[13px] ${quoteCode === x.code ? 'bg-ink font-semibold text-bg' : 'border border-line text-soft hover:text-ink'} disabled:opacity-40`}
                    title={x.usd ? `${x.code} at $${x.usd.toPrecision(5)} · you have ${x.balance}` : 'no fresh oracle price right now'}
                  >
                    {x.code}
                  </button>
                ))}
              </div>
              <span className="text-xs text-mute">Liquidity, trades and your dev fee are in this asset. Every token starts at ${data.startUsd.toLocaleString('en-US')} whatever you pick.</span>
            </div>
            <Field label={`Your dev fee: ${(fee / 100).toFixed(2)}% of every trade`} hint="Collected on every buy and sell; you claim it to your vault whenever you like. Set now, at launch: it can never be changed afterwards.">
              <input type="range" min={0} max={100} step={10} value={fee} onChange={(e) => setFee(Number(e.target.value))} className="accent-accent" />
            </Field>
            <Field
              label={`Your first buy in ${quoteCode} (optional)`}
              hint={
                <>
                  Bought in the same transaction as the launch, so nobody can buy before you. At most 5% of the supply (about {sig(maxFirst)} {quoteCode}). Your vault has {amountText(q?.balance ?? '0')} {quoteCode}.
                  {est !== null && ` About ${Math.floor(est).toLocaleString('en-US')} ${symbol || 'tokens'}.`}
                </>
              }
            >
              <input className={inputClass} inputMode="decimal" value={firstBuy} placeholder="0" onChange={(e) => setFirstBuy(e.target.value.replace(',', '.'))} />
            </Field>
            <ErrorNote error={act.error} />
            <Button type="submit" busy={act.busy} disabled={!name.trim() || !symbol || symbolBlocked || !virtualQ || Number(firstBuy) > maxFirst}>
              Review
            </Button>
          </form>
        )}
      </Card>
      <aside className="flex flex-col gap-4">
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-3">
            <TokenAvatar pool={preview} size={52} />
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold">{name || 'Token name'}</span>
              <span className="text-xs text-mute">{symbol || 'SYMBOL'}</span>
            </div>
          </div>
          {info.description && <p className="text-[12.5px] leading-relaxed text-soft">{info.description}</p>}
          <ul className="flex flex-col gap-1.5 text-[12.5px] text-soft">
            <li>Supply: 1,000,000,000, fixed. No mint, no admin, no freeze.</li>
            <li>
              Starts at a market value of ${data.startUsd.toLocaleString('en-US')}
              {virtualQ ? ` (${sig(virtualQ)} ${quoteCode} of virtual liquidity today)` : ''} on a constant-product curve.
            </li>
            <li>Trades, liquidity and your dev fee are all in {quoteCode}.</li>
            <li>Pool fee: 0.3%, stays in the pool. The launchpad takes nothing.</li>
            <li>Your dev fee collects in the launchpad; claim it to your vault whenever you like.</li>
            <li>Liquidity is locked: nobody can pull it, you included. At three times its starting liquidity in real money it graduates to the STEQ DEX, where it stays locked forever and anyone can add more.</li>
          </ul>
        </Card>
        <WarnNote>Launching costs only the network fee. Tokens on a launchpad can lose all their value: keep amounts small.</WarnNote>
      </aside>
    </div>
  );
}

/** The chart's look, remembered per browser: a line (the default) or candles. */
type ChartPrefs = { mode: 'line' | 'candles'; interval: number | 'auto' };
function loadChartPrefs(): ChartPrefs {
  try {
    const v = JSON.parse(localStorage.getItem('steq.chart') ?? 'null');
    if (v && (v.mode === 'line' || v.mode === 'candles') && (v.interval === 'auto' || CANDLE_INTERVALS.some((i) => i.sec === v.interval))) return v;
  } catch {
    // no storage here: fall back to the default
  }
  return { mode: 'line', interval: 'auto' };
}
function saveChartPrefs(p: ChartPrefs) {
  try {
    localStorage.setItem('steq.chart', JSON.stringify(p));
  } catch {
    // not kept, that is fine
  }
}

function PriceChart({ points, quoteUsd, code }: { points: { t: number; price: number }[]; quoteUsd: number | null; code: string }) {
  const [prefs, setPrefs] = useState<ChartPrefs>(loadChartPrefs);
  const set = (p: Partial<ChartPrefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    saveChartPrefs(next);
  };
  const W = 720;
  const H = 220;
  if (points.length < 2) return <div className="flex h-[220px] items-center justify-center text-[13px] text-mute">No trades yet: the chart starts with the first trade.</div>;
  const mult = 1_000_000_000 * (quoteUsd ?? 1);
  const fmtV = (v: number) => (quoteUsd ? usdCompact(v) : qText(v, code));
  // intervals small enough to be useful and large enough to draw
  const offered = CANDLE_INTERVALS.filter((i) => candleSlots(points, i.sec) <= MAX_CANDLE_SLOTS);
  const sec = prefs.interval !== 'auto' && offered.some((i) => i.sec === prefs.interval) ? prefs.interval : autoInterval(points);
  const candles = prefs.mode === 'candles' ? buildCandles(points, sec).map((c) => ({ ...c, open: c.open * mult, high: c.high * mult, low: c.low * mult, close: c.close * mult })) : [];
  const vals = points.map((p) => p.price * mult);
  const lo = prefs.mode === 'candles' ? Math.min(...candles.map((c) => c.low)) : Math.min(...vals);
  const hi = prefs.mode === 'candles' ? Math.max(...candles.map((c) => c.high)) : Math.max(...vals);
  const pad = (hi - lo) * 0.12 || hi * 0.05 || 1;
  const y = (v: number) => H - 6 - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - 12);
  const up = vals[vals.length - 1] >= vals[0];
  const col = up ? '#4ADE80' : '#F87171';
  const tab = (on: boolean) => `rounded-md px-2 py-0.5 ${on ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`;
  const when = (t: number) => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  let body;
  if (prefs.mode === 'candles') {
    const first = candles[0].t;
    const slots = Math.max(1, Math.round((candles[candles.length - 1].t - first) / sec) + 1);
    const slotW = (W - 8) / slots;
    const bodyW = Math.max(1, slotW * 0.7);
    body = candles.map((c) => {
      const cx = 4 + ((c.t - first) / sec + 0.5) * slotW;
      const green = c.close >= c.open;
      const fill = green ? '#4ADE80' : '#F87171';
      const top = y(Math.max(c.open, c.close));
      const h = Math.max(1, y(Math.min(c.open, c.close)) - top);
      return (
        <g key={c.t}>
          <title>{`${when(c.t)} · open ${fmtV(c.open)} · high ${fmtV(c.high)} · low ${fmtV(c.low)} · close ${fmtV(c.close)} · ${c.trades} trade${c.trades === 1 ? '' : 's'}`}</title>
          <line x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} stroke={fill} strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <rect x={cx - bodyW / 2} y={top} width={bodyW} height={h} fill={fill} />
        </g>
      );
    });
  } else {
    const t0 = points[0].t;
    const t1 = Math.max(points[points.length - 1].t, t0 + 1);
    const x = (t: number) => ((t - t0) / (t1 - t0)) * (W - 8) + 4;
    // a step line: the price holds until the next trade
    let d = `M${x(points[0].t)},${y(vals[0])}`;
    for (let i = 1; i < points.length; i++) d += ` H${x(points[i].t)} V${y(vals[i])}`;
    body = (
      <>
        <defs>
          <linearGradient id="lpfill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={col} stopOpacity="0.28" />
            <stop offset="100%" stopColor={col} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${d} V${H} H${x(points[0].t)} Z`} fill="url(#lpfill)" />
        <path d={d} fill="none" stroke={col} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] text-mute">
        <div className="flex gap-0.5 rounded-lg bg-bg p-0.5">
          <button type="button" className={tab(prefs.mode === 'line')} onClick={() => set({ mode: 'line' })}>
            Line
          </button>
          <button type="button" className={tab(prefs.mode === 'candles')} onClick={() => set({ mode: 'candles' })}>
            Candles
          </button>
        </div>
        {prefs.mode === 'candles' && (
          <div className="flex gap-0.5">
            <button type="button" className={tab(prefs.interval === 'auto' || !offered.some((i) => i.sec === prefs.interval))} onClick={() => set({ interval: 'auto' })}>
              Auto
            </button>
            {offered.map((i) => (
              <button key={i.sec} type="button" className={tab(prefs.interval === i.sec)} onClick={() => set({ interval: i.sec })}>
                {i.label}
              </button>
            ))}
          </div>
        )}
        <span className="ml-auto">
          Market value · {quoteUsd ? 'USD' : code} · high {fmtV(hi)} · low {fmtV(lo)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full" preserveAspectRatio="none" role="img" aria-label={prefs.mode === 'candles' ? 'Market value as candles' : 'Market value after every trade'}>
        {body}
      </svg>
    </div>
  );
}

function TokenPage({ token, data, explorer, onBack, onChanged }: { token: string; data: LaunchData; explorer: string; onBack: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<LaunchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    call<LaunchDetail>({ type: 'launchDetail', token }).then(
      (d) => {
        setDetail(d);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    void load();
  }, [token]);
  if (error) return <ErrorNote error={error} />;
  if (!detail)
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-mute">
        <Spinner />
        <span>Reading the pool and its trades…</span>
      </div>
    );
  const p = detail.pool;
  const refresh = () => {
    void load();
    onChanged();
  };
  const stats: [string, string][] = [
    ['Market value', value(p)],
    ['Price', p.quoteUsd ? `$${priceSig(p.priceQuote * p.quoteUsd)}` : `${priceSig(p.priceQuote)} ${p.quoteCode}`],
    [p.graduated ? `${p.quoteCode} in the STEQ DEX pair` : `${p.quoteCode} in the pool`, `${amountText(p.liquidityQuote)} ${p.quoteCode}`],
    ['Volume', `${amountText(p.volumeQuote)} ${p.quoteCode}`],
    ['Trades', String(p.trades)],
    ['Dev fee', `${(p.creatorFeeBps / 100).toFixed(2)}% · fixed`],
    ['Dev holds', `${detail.devShare.toLocaleString('en-US', { maximumFractionDigits: 2 })}% of supply`],
    ['You hold', `${amountText(p.holding)} ${p.symbol}`],
  ];
  return (
    <div className="flex flex-col gap-5">
      <button type="button" onClick={onBack} className="self-start text-[13px] text-mute hover:text-ink">
        ← All tokens
      </button>
      <div className="flex flex-wrap items-center gap-4">
        <TokenAvatar pool={p} size={60} />
        <div className="flex flex-col gap-0.5">
          <h2 className="font-display text-2xl font-semibold">{p.name}</h2>
          <span className="text-[13px] text-mute">
            {p.symbol} ·{' '}
            <a className="font-mono hover:underline" href={`${explorer}/contract/${p.token}`} target="_blank" rel="noreferrer">
              {short(p.token, 6, 6)}
            </a>{' '}
            · by{' '}
            <a className="font-mono hover:underline" href={`${explorer}/contract/${p.creator}`} target="_blank" rel="noreferrer">
              {p.mine ? 'your vault' : `dev ${short(p.creator, 5, 5)}`}
            </a>{' '}
            · {ago(p.createdAt)}
          </span>
        </div>
      </div>
      <BondedBar pool={p} big />
      {p.spam && <WarnNote>{p.spam}</WarnNote>}
      {detail.info && <InfoBlock info={detail.info} />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {stats.map(([k, v]) => (
              <Card key={k} className="flex flex-col gap-0.5 p-3.5">
                <span className="text-[11.5px] text-mute">{k}</span>
                <span className="text-[15px] font-semibold">{v}</span>
              </Card>
            ))}
          </div>
          <Card className="p-4">
            <PriceChart points={detail.points} quoteUsd={p.quoteUsd} code={p.quoteCode} />
            {detail.partial && <p className="mt-1 text-[11.5px] text-mute">Only the last week of trades is shown: public RPCs keep about a week of events.</p>}
          </Card>
          <Card className="flex flex-col p-4">
            <h3 className="mb-2 text-[14px] font-semibold">Recent trades</h3>
            {detail.trades.length === 0 ? (
              <p className="text-[13px] text-mute">No trades yet.</p>
            ) : (
              <table className="w-full text-[12.5px]">
                <thead className="text-left text-mute">
                  <tr>
                    <th className="py-1.5 font-normal">Side</th>
                    <th className="font-normal">{p.quoteCode}</th>
                    <th className="font-normal">{p.symbol}</th>
                    <th className="font-normal">Trader</th>
                    <th className="text-right font-normal">When</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.trades.map((t) => (
                    <tr key={`${t.hash}${t.buy}`} className="border-t border-line">
                      <td className={`py-1.5 font-semibold ${t.buy ? 'text-good' : 'text-bad'}`}>
                        {t.buy ? 'Buy' : 'Sell'}
                        {t.dex && <span className="ml-1 text-[10.5px] font-normal text-mute">DEX</span>}
                      </td>
                      <td>{amountText(t.amount)}</td>
                      <td>{amountText(t.tokens)}</td>
                      <td className="font-mono">{t.trader === data.vault ? 'you' : short(t.trader, 4, 4)}</td>
                      <td className="text-right">
                        <a href={`${explorer}/tx/${t.hash}`} target="_blank" rel="noreferrer" className="text-mute hover:text-ink">
                          {ago(Math.floor(t.at / 1000))}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
        <aside className="flex flex-col gap-4">
          <TradePanel pool={p} data={data} quoteBalance={detail.quoteBalance} explorer={explorer} onDone={refresh} />
          {p.graduated && p.pair && <LiquidityPanel pool={p} quoteBalance={detail.quoteBalance} explorer={explorer} onDone={refresh} />}
          {Number(p.holdingUnits) > 0 && <SendPanel pool={p} explorer={explorer} onDone={refresh} />}
          {(p.mine || p.feesToMe) && <ClaimPanel pool={p} explorer={explorer} onDone={refresh} />}
          {p.mine && !p.feeTo && <RedirectPanel pool={p} explorer={explorer} onDone={refresh} />}
          {p.mine && !p.logo && !p.image && <LogoPanel pool={p} explorer={explorer} onDone={refresh} />}
          <Card className="p-4 text-[12.5px] leading-relaxed text-soft">
            {p.graduated
              ? 'Graduated: the curve moved into its STEQ DEX pair at the same price and the tokens it no longer needed were burned. The liquidity it graduated with belongs to nobody and is locked forever; anyone can add more and take out only their own share. 0.3% of every trade stays in the pair for its liquidity'
              : `Fixed supply of 1,000,000,000 with no mint and no admin. The pool's liquidity is locked: nobody can withdraw it. Once it holds ${amountText(p.lineQuote)} ${p.quoteCode} it graduates to the STEQ DEX, where it stays locked forever. 0.3% of every trade stays in the pool`}
            {p.creatorFeeBps > 0 ? `, ${(p.creatorFeeBps / 100).toFixed(2)}% is booked for the dev, who claims it (fixed at launch, it can never change)` : ''}.
          </Card>
        </aside>
      </div>
    </div>
  );
}

function TradePanel({ pool, data, quoteBalance, explorer, onDone }: { pool: LaunchPool; data: LaunchData; quoteBalance: string; explorer: string; onDone: () => void }) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(100);
  const [quote, setQuote] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [capped, setCapped] = useState(false);
  const act = useLaunchAction(() => {
    setAmount('');
    setPct(null);
    onDone();
  });
  useEffect(() => {
    setQuote(null);
    if (!(Number(amount) > 0)) return;
    const t = setTimeout(() => {
      call<string>({ type: 'launchQuote', token: pool.token, side, amount }).then(setQuote, () => setQuote(null));
    }, 350);
    return () => clearTimeout(t);
  }, [amount, side, pool.token]);
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done={side === 'buy' ? 'Bought.' : 'Sold.'} />
      </Card>
    );
  const have = side === 'buy' ? quoteBalance : pool.holding;
  const unit = side === 'buy' ? pool.quoteCode : pool.symbol;
  const capInQuote = data.maxBuyUsd && pool.quoteUsd ? data.maxBuyUsd / pool.quoteUsd : null;
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1">
        {(['buy', 'sell'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => (setSide(s), setAmount(''), setPct(null), setCapped(false))}
            className={`rounded-lg py-2 text-sm font-semibold capitalize ${side === s ? (s === 'buy' ? 'bg-good/15 text-good' : 'bg-bad/15 text-bad') : 'text-mute'}`}
          >
            {s}
          </button>
        ))}
      </div>
      <Field label={`Amount in ${unit}`} hint={`Your vault has ${amountText(have)} ${unit}${side === 'buy' && capInQuote ? ` · at most $${data.maxBuyUsd} (${capInQuote.toPrecision(4)} ${pool.quoteCode}) per buy for now` : ''}`}>
        <div className="flex gap-2">
          <input className={inputClass} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => (setAmount(e.target.value.replace(',', '.')), setPct(null), setCapped(false))} />
        </div>
      </Field>
      <PercentChoice
        units={side === 'buy' ? toUnits(quoteBalance) : BigInt(pool.holdingUnits || '0')}
        active={pct}
        onPick={(p, u) => {
          // a buy stays under the per-buy limit, with a little room for the price moving before it lands
          const cap = side === 'buy' && capInQuote ? BigInt(Math.floor(capInQuote * 0.995 * 1e7)) : null;
          const over = cap !== null && u > cap;
          setAmount(fromUnits(over ? cap : u));
          setPct(p);
          setCapped(over);
        }}
      />
      {capped && <span className="-mt-2 text-[11.5px] text-mute">Lowered to the per-buy limit.</span>}
      <div className="flex justify-between text-[13px]">
        <span className="text-mute">You receive (about)</span>
        <span className="font-semibold">{quote ? `${amountText(quote)} ${side === 'buy' ? pool.symbol : pool.quoteCode}` : '–'}</span>
      </div>
      <SlippageChoice bps={slip} onChange={setSlip} />
      {pool.graduated && <span className="text-[11.5px] text-mute">Trades on the STEQ DEX {pool.symbol}/{pool.quoteCode} pair.</span>}
      <ErrorNote error={act.error} />
      <Button busy={act.busy} disabled={!(Number(amount) > 0)} onClick={() => void act.prepare({ action: side, token: pool.token, amount, slippageBps: slip })}>
        Review {side}
      </Button>
    </Card>
  );
}

const LINKS: [keyof LaunchInfo, string][] = [
  ['website', 'Website'],
  ['x', 'X'],
  ['telegram', 'Telegram'],
  ['other', 'Link'],
];
/** What the dev wrote at launch. Links are opened as plain links, never trusted beyond that. */
function InfoBlock({ info }: { info: LaunchInfo }) {
  const links = LINKS.filter(([k]) => /^https:\/\//.test(info[k]));
  if (!info.description && links.length === 0) return null;
  return (
    <Card className="flex flex-col gap-2.5 p-4">
      {info.description && <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap text-soft">{info.description}</p>}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {links.map(([k, label]) => (
            <a key={k} href={info[k]} target="_blank" rel="noreferrer noopener nofollow" title={info[k]} className="rounded-full border border-line px-3 py-1 text-xs text-soft hover:border-faint hover:text-ink">
              {label} ↗
            </a>
          ))}
        </div>
      )}
      <span className="text-[11px] text-mute">Written by the dev at launch. STEQ does not check these links.</span>
    </Card>
  );
}

function SendPanel({ pool, explorer, onDone }: { pool: LaunchPool; explorer: string; onDone: () => void }) {
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const act = useLaunchAction(() => {
    setAmount('');
    onDone();
  });
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done="Sent." />
      </Card>
    );
  return (
    <Card className="flex flex-col gap-3 p-5">
      <span className="text-[13.5px] font-semibold">Send {pool.symbol}</span>
      <Field label="To (G... or C... address)">
        <input className={`${inputClass} font-mono text-[12px]`} value={to} spellCheck={false} placeholder="G… or C…" onChange={(e) => setTo(e.target.value.trim())} />
      </Field>
      <Field label={`Amount · you have ${amountText(pool.holding)} ${pool.symbol}`}>
        <div className="flex gap-2">
          <input className={inputClass} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} />
          <Button type="button" variant="secondary" onClick={() => setAmount(pool.holding)}>
            Max
          </Button>
        </div>
      </Field>
      <ErrorNote error={act.error} />
      <Button variant="secondary" busy={act.busy} disabled={!to || !(Number(amount) > 0)} onClick={() => void act.prepare({ action: 'send', token: pool.token, to, amount })}>
        Review
      </Button>
    </Card>
  );
}

function LiquidityPanel({ pool, quoteBalance, explorer, onDone }: { pool: LaunchPool; quoteBalance: string; explorer: string; onDone: () => void }) {
  const [mode, setMode] = useState<'add' | 'remove'>('add');
  const [amount, setAmount] = useState('');
  const [pct, setPct] = useState(100);
  const [slip, setSlip] = useState(100);
  const act = useLaunchAction(() => {
    setAmount('');
    onDone();
  });
  const pr = pool.pair!;
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done={mode === 'add' ? 'Liquidity added.' : 'Liquidity taken out.'} />
      </Card>
    );
  const mine = Number(pr.myShares) > 0;
  // quote needed at the pair's current ratio for the tokens typed
  const needQuote = Number(amount) > 0 ? (Number(amount) * Number(pr.quoteReserve)) / Number(pr.tokenReserve) : 0;
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <div className="flex items-center justify-between">
        <h3 className="text-[14px] font-semibold">
          Liquidity · {pool.symbol}/{pool.quoteCode}
        </h3>
        <span className="text-[11.5px] text-mute">{pr.lockedPct.toLocaleString('en-US', { maximumFractionDigits: 1 })}% locked forever</span>
      </div>
      <div className="flex justify-between text-[12.5px]">
        <span className="text-mute">Your share</span>
        <span className="text-right font-semibold">
          {mine ? (
            <>
              {pr.myPct.toLocaleString('en-US', { maximumSignificantDigits: 3 })}% · {amountText(pr.myToken)} {pool.symbol} + {amountText(pr.myQuote)} {pool.quoteCode}
            </>
          ) : (
            'none yet'
          )}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1">
        {(['add', 'remove'] as const).map((m) => (
          <button key={m} type="button" disabled={m === 'remove' && !mine} onClick={() => setMode(m)} className={`rounded-lg py-2 text-sm font-semibold capitalize disabled:opacity-40 ${mode === m ? 'bg-card2 text-ink' : 'text-mute'}`}>
            {m}
          </button>
        ))}
      </div>
      {mode === 'add' ? (
        <>
          <Field label={`${pool.symbol} to add`} hint={`Your vault has ${amountText(pool.holding)} ${pool.symbol} and ${amountText(quoteBalance)} ${pool.quoteCode}`}>
            <div className="flex gap-2">
              <input className={inputClass} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} />
              {Number(pool.holdingUnits) > 0 && (
                <Button type="button" variant="secondary" onClick={() => setAmount(pool.holding)}>
                  Max
                </Button>
              )}
            </div>
          </Field>
          <div className="flex justify-between text-[13px]">
            <span className="text-mute">With (about)</span>
            <span className="font-semibold">{needQuote > 0 ? `${qText(needQuote, pool.quoteCode)}` : '–'}</span>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] text-mute">Take out</span>
          <div className="grid grid-cols-4 gap-1.5">
            {[25, 50, 75, 100].map((v) => (
              <button key={v} type="button" onClick={() => setPct(v)} className={`rounded-lg border py-1.5 text-[13px] ${pct === v ? 'border-accent bg-accent/15 text-accent' : 'border-line text-soft'}`}>
                {v}%
              </button>
            ))}
          </div>
        </div>
      )}
      <SlippageChoice bps={slip} onChange={setSlip} />
      <ErrorNote error={act.error} />
      <Button
        busy={act.busy}
        disabled={mode === 'add' ? !(Number(amount) > 0) : !mine}
        onClick={() => void act.prepare(mode === 'add' ? { action: 'addLiquidity', token: pool.token, amount, slippageBps: slip } : { action: 'removeLiquidity', token: pool.token, percent: pct, slippageBps: slip })}
      >
        Review {mode === 'add' ? 'adding liquidity' : 'taking out'}
      </Button>
      <p className="text-[11.5px] leading-relaxed text-mute">You earn your share of the 0.3% pool fee. Only you can take your share out; the locked base stays forever.</p>
    </Card>
  );
}

function ClaimPanel({ pool, explorer, onDone }: { pool: LaunchPool; explorer: string; onDone: () => void }) {
  const act = useLaunchAction(onDone);
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done="Claimed." />
      </Card>
    );
  const owed = Number(pool.devFeesQuote);
  const elsewhere = pool.feeTo && !pool.feesToMe;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-end justify-between">
        <div className="flex flex-col">
          <span className="text-[11.5px] text-mute">Dev fees to claim</span>
          <span className="font-display text-xl font-semibold">
            {amountText(pool.devFeesQuote)} {pool.quoteCode}
          </span>
        </div>
        <span className="text-right text-[11.5px] text-mute">
          claimed so far {amountText(pool.devFeesClaimedQuote)} {pool.quoteCode}
        </span>
      </div>
      {pool.feeTo && (
        <p className="break-all text-[12px] text-soft">
          {pool.feesToMe ? 'The dev redirected these fees to your vault, for good.' : `Redirected for good to ${pool.feeTo}.`}
        </p>
      )}
      <ErrorNote error={act.error} />
      <Button busy={act.busy} disabled={!(owed > 0)} onClick={() => void act.prepare({ action: 'claim', token: pool.token })}>
        {elsewhere ? `Claim to ${short(pool.feeTo!)}` : 'Claim to your vault'}
      </Button>
    </Card>
  );
}

function RedirectPanel({ pool, explorer, onDone }: { pool: LaunchPool; explorer: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const act = useLaunchAction(() => {
    setOpen(false);
    onDone();
  });
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done="Dev fees redirected." />
      </Card>
    );
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-left text-[12.5px] text-mute underline-offset-2 hover:text-ink hover:underline">
        Send all dev fees to another wallet, for good…
      </button>
    );
  return (
    <Card className="flex flex-col gap-3 p-5">
      <span className="text-[13.5px] font-semibold">Redirect {pool.symbol} dev fees</span>
      <p className="text-[12px] leading-relaxed text-soft">
        Every dev fee of this token, on the curve and on the STEQ DEX, plus what is not claimed yet, will go to this wallet. From then on anyone can press claim: the money can only go there. You stay the dev.
      </p>
      <Field label="Wallet address" hint="A STEQ vault or other contract (C...), or a Stellar account (G...) that can receive this asset">
        <input className={inputClass} placeholder="G... or C..." value={to} onChange={(e) => setTo(e.target.value.trim())} />
      </Field>
      <WarnNote>Permanent: this can be done only once and never changed back, not even to your own vault.</WarnNote>
      <ErrorNote error={act.error} />
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button busy={act.busy} disabled={!to} onClick={() => void act.prepare({ action: 'redirectFees', token: pool.token, to })}>
          Review
        </Button>
      </div>
    </Card>
  );
}

function LogoPanel({ pool, explorer, onDone }: { pool: LaunchPool; explorer: string; onDone: () => void }) {
  const [logo, setLogo] = useState<{ b64: string; uri: string; size: number } | null>(null);
  const act = useLaunchAction(onDone);
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done="Logo stored." />
      </Card>
    );
  return (
    <Card className="flex flex-col gap-3 p-5">
      <span className="text-[13.5px] font-semibold">{pool.symbol} has no logo yet</span>
      <LogoPicker logo={logo} onChange={setLogo} />
      <ErrorNote error={act.error} />
      <Button variant="secondary" busy={act.busy} disabled={!logo} onClick={() => logo && void act.prepare({ action: 'logo', token: pool.token, logo: logo.b64 })}>
        Review
      </Button>
    </Card>
  );
}

export function LaunchTeaser({ onOpenFull }: { onOpenFull: () => void }) {
  return (
    <Card className="flex flex-col gap-2 p-4">
      <span className="text-[13.5px] font-semibold">Launchpad</span>
      <p className="text-[12.5px] text-soft">Launch a token from your vault, or trade launched tokens, signed with ML-DSA-87. Locked liquidity, no mint. Opens in the full page view.</p>
      <Button variant="secondary" onClick={onOpenFull}>
        Open the launchpad
      </Button>
    </Card>
  );
}

/** Launchpad tokens the vault holds, for the wallet's Assets tab. */
export function LaunchHoldings({ network, onOpen }: { network: string; onOpen: () => void }) {
  const [pools, setPools] = useState<LaunchPool[] | null>(null);

  useEffect(() => {
    call<LaunchData>({ type: 'launchpad' }).then(
      (d) => {
        setPools(d.pools.filter((p) => Number(p.holdingUnits) > 0));
      },
      () => setPools([]),
    );
  }, [network]);
  if (!pools || pools.length === 0) return null;
  return (
    <div className="flex flex-col">
      <span className="pb-1 pt-2 text-xs text-mute">Launchpad tokens</span>
      {pools.map((p) => {
        const worth = Number(p.holding) * p.priceQuote;
        return (
          <button key={p.token} type="button" onClick={onOpen} className="flex items-center gap-3 border-b border-line py-2.5 text-left last:border-0">
            <TokenAvatar pool={p} size={32} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[14px] font-semibold">{p.name}</span>
              <span className="text-[11.5px] text-mute">
                {amountText(p.holding)} {p.symbol}
              </span>
            </div>
            <span className="ml-auto text-right text-[13px] font-semibold">{p.quoteUsd ? usdCompact(worth * p.quoteUsd) : `${amountText(String(worth))} ${p.quoteCode}`}</span>
          </button>
        );
      })}
    </div>
  );
}
