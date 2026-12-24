import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { call, type AssetBalance, type HistoryItem, type NetworkName } from '../../lib/messages';
import { priceSeries, type AssetRef, type Point, type Range, type Series } from '../../lib/market';
import { amountText, Button, CopyButton, Modal, short, TxLink, usd } from '../components';
import { TokenBadge } from './Tabs';

const RANGES: Range[] = ['24H', '7D', '30D'];

function compactUsd(n: number) {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return usd(n) ?? '';
}

function fmtUnit(p: number, unit: 'USD' | 'XLM') {
  return unit === 'USD' ? priceText(p) : `${p.toPrecision(5)} XLM`;
}

function priceText(p: number) {
  if (p >= 1) return usd(p) ?? '';
  return `$${p.toPrecision(4)}`;
}

/** A token's own screen: price chart, market numbers, balances, contract and its activity. */
export function TokenDetail({
  asset,
  usdc,
  courierAmount,
  network,
  explorer,
  onClose,
  onSend,
  onSwap,
  onReceive,
}: {
  asset: AssetBalance;
  /** the network's USDC, the USD reference for prices */
  usdc: AssetRef | null;
  courierAmount: string | null;
  network: NetworkName;
  explorer: string;
  onClose: () => void;
  onSend: () => void;
  onSwap: () => void;
  onReceive: () => void;
}) {
  const [range, setRange] = useState<Range>('24H');
  const [series, setSeries] = useState<Series | null>(null);
  const [day, setDay] = useState<Series | null>(null);
  const [sError, setSError] = useState<string | null>(null);
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const ref: AssetRef = { code: asset.code, issuer: asset.issuer };
  // testnet trades are play money, so they are not shown as prices
  const charted = network === 'mainnet' && Boolean(usdc) && (asset.code === 'XLM' || Boolean(asset.issuer));

  useEffect(() => {
    if (!charted || !usdc) return;
    let live = true;
    setSeries(null);
    setSError(null);
    priceSeries(network, ref, usdc, range).then(
      (s) => {
        if (!live) return;
        setSeries(s);
        if (range === '24H') setDay(s);
      },
      (e: Error) => live && setSError(e.message),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the rest follows from the asset and the network
  }, [asset.code, range, network]);

  useEffect(() => {
    call<HistoryItem[]>({ type: 'history' }).then(
      (h) => setItems(h.filter((it) => new RegExp(`(^|[^A-Za-z0-9])${asset.code}([^A-Za-z0-9]|$)`).test(it.summary))),
      () => setItems([]),
    );
  }, [asset.code]);

  const total = Number(asset.amount) + Number(courierAmount ?? 0);
  const last = day?.points.length && day.unit === 'USD' ? day.points[day.points.length - 1].price : null;
  const price = asset.price ?? last;

  return (
    <Modal title={asset.name} onClose={onClose}>
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <TokenBadge code={asset.code} size={44} />
          <div className="flex flex-col">
            <span className="font-display text-2xl font-semibold">{price !== null && price !== undefined ? priceText(price) : asset.code}</span>
            {day?.change !== null && day?.change !== undefined ? (
              <span className={`text-[13px] font-medium ${day.change >= 0 ? 'text-good' : 'text-bad'}`}>
                {day.change >= 0 ? '+' : ''}
                {day.change.toFixed(2)}% · 24h{day.unit === 'XLM' ? ' in XLM' : ''}
              </span>
            ) : (
              <span className="text-[13px] text-mute">{asset.name}</span>
            )}
          </div>
        </div>

        {/* chart */}
        <div className="flex flex-col gap-2">
          {!charted ? (
            <div className="flex h-24 items-center justify-center rounded-xl bg-bg px-4 text-center text-[13px] text-mute">
              {network !== 'mainnet'
                ? 'Testnet has no real market, so there is no price chart here. Switch to mainnet to see one.'
                : 'This token only exists as a contract, so it has no trade history on the Stellar DEX to chart.'}
            </div>
          ) : (
            <>
              {sError ? (
                <div className="flex h-40 items-center justify-center text-center text-[13px] text-mute">{sError}</div>
              ) : !series ? (
                <div className="flex h-40 items-center justify-center text-[13px] text-mute">Loading price history…</div>
              ) : series.points.length < 2 ? (
                <div className="flex h-40 items-center justify-center px-4 text-center text-[13px] text-mute">Not enough trades on the network in this range for a chart.</div>
              ) : (
                <Chart points={series.points} unit={series.unit} />
              )}
              <div className="flex gap-1 self-center rounded-lg bg-bg p-1" role="tablist" aria-label="Chart range">
                {RANGES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={range === r}
                    onClick={() => setRange(r)}
                    className={`rounded-md px-3 py-1 text-xs font-semibold ${range === r ? 'bg-card2 text-ink' : 'text-mute hover:text-soft'}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* actions */}
        <div className="grid grid-cols-3 gap-2">
          <Button variant="secondary" onClick={onSend}>
            Send
          </Button>
          <Button variant="secondary" onClick={onReceive}>
            Receive
          </Button>
          <Button variant="secondary" onClick={onSwap}>
            Swap
          </Button>
        </div>

        {/* balances */}
        <section className="flex flex-col gap-1 rounded-xl bg-bg p-4 text-[13px]">
          <Row label="In your vault" value={`${amountText(asset.amount)} ${asset.code}`} />
          {courierAmount !== null && <Row label="On your courier" value={`${amountText(courierAmount)} ${asset.code}`} />}
          <Row label="Total" value={`${amountText(String(total))} ${asset.code}${price ? ` · ${usd(total * price) ?? ''}` : ''}`} strong />
        </section>

        {/* market */}
        {series && series.points.length > 0 && (
          <section className="flex flex-col gap-1 rounded-xl bg-bg p-4 text-[13px]">
            {series.high !== null && <Row label={`${range} high`} value={fmtUnit(series.high, series.unit)} />}
            {series.low !== null && <Row label={`${range} low`} value={fmtUnit(series.low, series.unit)} />}
            <Row label={`Trades (${range})`} value={series.trades.toLocaleString('en-US')} />
            {day?.volumeUsd !== null && day?.volumeUsd !== undefined && <Row label="24h volume" value={compactUsd(day.volumeUsd)} />}
            <p className="pt-1 text-[11.5px] text-mute">
              From {series.source} on the Stellar network (order books and classic pools, via Horizon). Swaps in STEQ use their own on-chain quotes.
            </p>
          </section>
        )}

        {/* contract */}
        <section className="flex flex-col gap-2 text-[13px]">
          <h3 className="text-xs font-semibold tracking-wide text-mute uppercase">Contract</h3>
          {asset.sac && <AddrRow label="Token contract" value={asset.sac} href={`${explorer}/contract/${asset.sac}`} />}
          {asset.issuer && <AddrRow label="Issuer" value={asset.issuer} href={`${explorer}/account/${asset.issuer}`} />}
          {!asset.issuer && asset.code === 'XLM' && <Row label="Issuer" value="native (Stellar Lumens)" />}
          <Row label="Decimals" value={String(asset.decimals)} />
        </section>

        {/* activity */}
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold tracking-wide text-mute uppercase">Your {asset.code} activity</h3>
          {items === null ? (
            <p className="py-3 text-[13px] text-mute">Loading…</p>
          ) : items.length === 0 ? (
            <p className="py-3 text-[13px] text-mute">No {asset.code} activity in this wallet yet.</p>
          ) : (
            <ul className="flex flex-col">
              {items.slice(0, 20).map((it) => (
                <li key={`${it.hash}-${it.kind}-${it.summary}`} className="flex items-start justify-between gap-3 border-b border-line py-2.5 last:border-0">
                  <div className="flex min-w-0 flex-col">
                    <span className={`truncate text-[13px] ${it.kind === 'receive' && !it.warning ? 'text-good' : ''}`}>
                      {it.kind === 'receive' ? '+ ' : ''}
                      {it.summary.replace(/(G|C)[A-Z2-7]{55}/g, (s) => short(s))}
                    </span>
                    <span className="text-[11.5px] text-mute">{new Date(it.at).toLocaleString()}</span>
                  </div>
                  <TxLink explorer={explorer} hash={it.hash} label="View" noFee />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-mute">{label}</span>
      <span className={`text-right ${strong ? 'font-semibold text-ink' : 'text-soft'}`}>{value}</span>
    </div>
  );
}

function AddrRow({ label, value, href }: { label: string; value: string; href: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-mute">{label}</span>
      <span className="flex items-center gap-2">
        <a href={href} target="_blank" rel="noreferrer" className="font-mono text-[12px] text-soft hover:text-ink hover:underline" title={value}>
          {short(value, 6, 6)}
        </a>
        <CopyButton text={value} label="Copy" />
      </span>
    </div>
  );
}

/** Line chart in SVG with a hover readout. No chart library. */
export function Chart({ points, unit = 'USD' }: { points: Point[]; unit?: 'USD' | 'XLM' }) {
  const W = 360;
  const H = 150;
  const PAD = 6;
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const fillId = `steq-chart-fill-${useId().replace(/:/g, '')}`;
  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const prices = points.map((p) => p.price);
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    const span = hi - lo || hi * 0.01 || 1;
    const t0 = points[0].t;
    const t1 = points[points.length - 1].t;
    // x follows time, so quiet hours with no trades keep their real width
    const x = (i: number) => PAD + ((points[i].t - t0) / (t1 - t0 || 1)) * (W - 2 * PAD);
    const y = (v: number) => PAD + (1 - (v - lo) / span) * (H - 2 * PAD);
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`).join(' ');
    return { x, y, line, area: `${line} L${x(points.length - 1)},${H} L${x(0)},${H} Z`, up: points[points.length - 1].price >= points[0].price };
  }, [points]);
  if (!geo) return <div className="flex h-40 items-center justify-center text-[13px] text-mute">Not enough trades in this range for a chart.</div>;
  const color = geo.up ? 'var(--color-good)' : 'var(--color-bad)';
  const h = hover !== null ? points[hover] : null;
  const fmtTime = (t: number) => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="relative">
      <div className="mb-1 h-4 text-[12px] text-mute">{h ? `${fmtUnit(h.price, unit)} · ${fmtTime(h.t)}` : unit === 'XLM' ? 'Price in XLM' : ''}</div>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-40 w-full touch-none"
        role="img"
        aria-label="Price chart"
        onPointerMove={(e) => {
          const r = ref.current!.getBoundingClientRect();
          const rel = (e.clientX - r.left) / r.width;
          const target = points[0].t + rel * (points[points.length - 1].t - points[0].t);
          let best = 0;
          for (let i = 1; i < points.length; i++) if (Math.abs(points[i].t - target) < Math.abs(points[best].t - target)) best = i;
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={geo.area} fill={`url(#${fillId})`} />
        <path d={geo.line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {h && hover !== null && (
          <>
            <line x1={geo.x(hover)} x2={geo.x(hover)} y1={0} y2={H} stroke="var(--color-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <circle cx={geo.x(hover)} cy={geo.y(h.price)} r="3.5" fill={color} />
          </>
        )}
      </svg>
    </div>
  );
}
