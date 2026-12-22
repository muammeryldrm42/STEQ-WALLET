import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { AreaSeries, CandlestickSeries, ColorType, createChart, CrosshairMode, HistogramSeries, LineStyle, type IChartApi, type ISeriesApi, type SeriesType, type UTCTimestamp } from 'lightweight-charts';
import { call, type DefiDay, type DefiHistory, type DefiPool, type DepthStep } from '../../lib/messages';
import { chartNumber, depthBars, flipSlots, joinSlots, SLOT, volumeBars } from '../../../../core/chart-math.mjs';
import { priceAt, priceNow, rangeAmounts } from '../../../../core/range-math.mjs';
import { Button, Card, ErrorNote, Spinner } from '../components';
import { ChartCredit, COLORS, tz, untz } from './LaunchChart';
import { decimalsOf, isAlike, priceText } from './DefiRange';
import { usdCompact } from './Launchpad';

// Charts by TradingView Lightweight Charts (Apache-2.0, https://www.tradingview.com/), drawn from the pool's own
// events and storage on the ledger (core/pool-history.mjs). Public nodes keep events for seven days, so a week is
// the most the charts show.

const HOUR = 3600;
const DAY = 86_400;
const ACCENT = '#5eead4';
const TABS = [
  ['price', 'Price'],
  ['volume', 'Volume'],
  ['liquidity', 'Liquidity'],
  ['depth', 'Liquidity distribution'],
] as const;
type Tab = (typeof TABS)[number][0];

const pill = (on: boolean) => `rounded-full px-3 py-1 text-[12.5px] transition-colors ${on ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`;
const group = 'flex items-center gap-0.5 rounded-full border border-line bg-bg p-0.5';
const when = (t: number, withTime = true) => new Date(t * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', ...(withTime && { hour: '2-digit', minute: '2-digit' }) });
/** Five digits of a price: a stable pool moves in the fourth. */
const priceNumber = (v: number) => (v >= 10_000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : v >= 0.001 ? v.toLocaleString('en-US', { maximumSignificantDigits: 5 }) : chartNumber(v));
/** How far something moved, in words and in a color. */
function moved(first: number, last: number, text: (n: number) => string) {
  const pct = first > 0 ? (last / first - 1) * 100 : 0;
  if (Math.abs(pct) < 0.005) return { note: 'no change', tone: undefined, line: ACCENT };
  const tone = pct > 0 ? COLORS.up : COLORS.down;
  // a pool that was empty and filled again: percent say nothing there
  return { note: pct > 1000 ? `from ${text(first)}` : `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`, tone, line: tone };
}
const money = (h: DefiHistory, n: number) => (h.unit === 'usd' ? usdCompact(n) : `${chartNumber(n)} ${h.unit}`).replace(/\.0+(?=[KMB])/, '');
const span = (h: DefiHistory) => {
  const days = (h.to - h.from) / DAY;
  return days > 6.5 ? '7 days' : days > 1.5 ? `${Math.round(days)} days` : '24 hours';
};

function Choice<T extends string | number>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className={group} role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} className={pill(value === v)} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** The number a chart is about, its change, and its buttons. */
function Head({ label, value, note, tone, children }: { label: string; value: string; note: ReactNode; tone?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col">
        <span className="text-[11.5px] text-mute">{label}</span>
        <span className="font-display text-[24px] leading-tight font-semibold tracking-tight">{value}</span>
        <span className="text-[12.5px] text-mute" style={tone ? { color: tone } : undefined}>
          {note}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <div className="flex h-[280px] items-center justify-center px-6 text-center text-[13px] text-mute">{children}</div>;

type Drawn = { time: UTCTimestamp; value: number } | { time: UTCTimestamp; open: number; high: number; low: number; close: number };
/**
 * One series in a chart. `describe` puts what is under the pointer in words. The chart is built again only when its kind
 * changes: new data goes into the one on the page, so a refresh does not undo zooming.
 */
function Plot({ kind, data, color, format, describe, times }: { kind: 'line' | 'candles' | 'bars'; data: Drawn[]; color: string; format: (v: number) => string; describe: (d: Drawn) => string; times: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<{ api: IChartApi; series: ISeriesApi<SeriesType>; fitted: string } | null>(null);
  const [hover, setHover] = useState<Drawn | null>(null);
  const latest = useRef(format);
  latest.current = format;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const api = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: COLORS.text, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: COLORS.grid }, horzLines: { color: COLORS.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: kind === 'bars' ? 0 : 0.08 } },
      timeScale: { borderVisible: false, timeVisible: times, secondsVisible: false, rightOffset: 1, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: COLORS.text, width: 1, style: LineStyle.Dashed, labelBackgroundColor: COLORS.label },
        horzLine: { color: COLORS.text, width: 1, style: LineStyle.Dashed, labelBackgroundColor: COLORS.label },
      },
      // the page scrolls with the wheel; the chart moves by dragging, and zooms with a pinch or on its axes
      handleScroll: { mouseWheel: false },
      handleScale: { axisPressedMouseMove: true, mouseWheel: false, pinch: true },
    });
    const priceFormat = { type: 'custom' as const, formatter: (v: number) => latest.current(v), minMove: 1e-12 };
    const series: ISeriesApi<SeriesType> =
      kind === 'candles'
        ? api.addSeries(CandlestickSeries, { upColor: COLORS.up, downColor: COLORS.down, borderVisible: false, wickUpColor: COLORS.up, wickDownColor: COLORS.down, priceFormat, priceLineStyle: LineStyle.Dashed })
        : kind === 'bars'
          ? api.addSeries(HistogramSeries, { priceFormat, priceLineVisible: false, lastValueVisible: false })
          : api.addSeries(AreaSeries, { lineWidth: 2, priceFormat, priceLineStyle: LineStyle.Dashed, crosshairMarkerRadius: 4, crosshairMarkerBorderColor: '#0a0c0f' });
    chart.current = { api, series, fitted: '' };
    api.subscribeCrosshairMove((e) => setHover(e.time !== undefined ? ((e.seriesData.get(series) as Drawn | undefined) ?? null) : null));
    return () => {
      api.remove();
      chart.current = null;
    };
  }, [kind, times]);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    if (kind === 'line') c.series.applyOptions({ lineColor: color, topColor: `${color}55`, bottomColor: `${color}00` });
    if (kind === 'bars') c.series.applyOptions({ color: `${color}b0` });
    c.series.setData(data as never);
    // another period or size of the pieces: show all of it. A refresh keeps what the user is looking at
    const shape = data.length ? `${data[0].time}:${Number(data[1]?.time ?? 0) - Number(data[0].time)}` : '';
    if (shape !== c.fitted) c.api.timeScale().fitContent();
    c.fitted = shape;
  }, [data, color, kind, times]);

  const shown = hover ?? data[data.length - 1];
  return (
    <div className="flex flex-col gap-2">
      <div className="min-h-4 font-mono text-[11.5px] text-mute">{shown && describe(shown)}</div>
      {/* laid over its frame, so that the chart never keeps a shrinking window wide */}
      <div className="relative h-[280px] w-full">
        <div ref={box} className="absolute inset-0" />
      </div>
    </div>
  );
}

const INTERVALS = [
  [SLOT, '5m'],
  [900, '15m'],
  [HOUR, '1h'],
  [4 * HOUR, '4h'],
] as const;

function PriceChart({ pool, h }: { pool: DefiPool; h: DefiHistory }) {
  const [sec, setSec] = useState<number>(900);
  const [mode, setMode] = useState<'line' | 'candles'>('line');
  const [turned, setTurned] = useState(false);
  const flipped = (h.quote === 0) !== turned;
  const [base, quote] = flipped ? [pool.tokens[1].code, pool.tokens[0].code] : [pool.tokens[0].code, pool.tokens[1].code];
  const slots = useMemo(() => joinSlots(flipped ? flipSlots(h.slots) : h.slots, sec), [h, sec, flipped]);
  const data = useMemo(() => slots.map((s): Drawn => (mode === 'candles' ? { time: tz(s.t), open: s.open, high: s.high, low: s.low, close: s.close } : { time: tz(s.t), value: s.close })), [slots, mode]);
  const [first, last] = [slots[0], slots[slots.length - 1]];
  const quiet = !h.slots.some((s) => s.trades > 0);
  const change = moved(first?.open ?? 0, last?.close ?? 0, priceNumber);
  const known = last && !(quiet && pool.kind === 'stable'); // a stable pool shows its price only in a trade
  return (
    <>
      <Head label={`Price of ${base}`} value={known ? `${priceNumber(last.close)} ${quote}` : '–'} note={quiet ? `no trades for ${span(h)}` : `${change.note} in ${span(h)}`} tone={quiet ? undefined : change.tone}>
        <button type="button" aria-label={`Show the price of ${quote} in ${base}`} title={`Show the price of ${quote} in ${base}`} onClick={() => setTurned((v) => !v)} className={`${group} px-3 py-1.5 text-[12.5px] text-mute hover:text-ink`}>
          ⇄
        </button>
        <Choice label="Kind of chart" options={[['line', 'Line'], ['candles', 'Candles']] as const} value={mode} onChange={setMode} />
        <Choice label="Time per point" options={INTERVALS} value={sec} onChange={setSec} />
      </Head>
      {quiet ? (
        <Empty>Nobody has traded in this pool for {span(h)}.</Empty>
      ) : (
        <Plot
          kind={mode}
          data={data}
          color={change.line}
          times
          format={priceNumber}
          describe={(d) => `${when(untz(Number(d.time)))} · ${'open' in d ? `O ${priceNumber(d.open)}  H ${priceNumber(d.high)}  L ${priceNumber(d.low)}  C ${priceNumber(d.close)}` : priceNumber(d.value)} ${quote}`}
        />
      )}
    </>
  );
}

const PERIODS = [
  [1, '1D'],
  [7, '1W'],
] as const;

function VolumeChart({ h, day }: { h: DefiHistory; day: DefiDay | null }) {
  const [days, setDays] = useState<number>(7);
  const sec = days === 1 ? HOUR : 4 * HOUR;
  const bars = useMemo(() => volumeBars(h.slots, sec, Math.max(h.from, h.to - days * DAY), h.to), [h, sec, days]);
  const data = useMemo(() => bars.map((b): Drawn => ({ time: tz(b.t), value: b.volume })), [bars]);
  const all = h.slots.reduce((sum, s) => sum + s.volume, 0);
  const covered = Math.max(1, (h.to - h.from) / DAY);
  const today = day?.usd ?? h.slots.reduce((sum, s) => sum + (s.t >= h.to - DAY ? s.volume : 0), 0);
  const trades = new Map(bars.map((b) => [Number(tz(b.t)), b.trades]));
  const quiet = bars.every((b) => b.trades === 0);
  return (
    <>
      <Head label={`Traded in the last ${days === 1 ? '24 hours' : span(h)}`} value={quiet ? 'nothing' : money(h, days === 1 ? today : all)} note={quiet ? '' : days === 1 ? 'one bar per hour' : `about ${money(h, all / covered)} a day · one bar per 4 hours`}>
        <Choice label="Period" options={PERIODS} value={days} onChange={setDays} />
      </Head>
      {quiet ? (
        <Empty>Nobody has traded in this pool for {days === 1 ? '24 hours' : span(h)}.</Empty>
      ) : (
        <Plot
          kind="bars"
          data={data}
          color={ACCENT}
          times
          format={(v) => money(h, v)}
          describe={(d) => {
            const [n, t] = [trades.get(Number(d.time)) ?? 0, untz(Number(d.time))];
            return `${when(t)} to ${new Date(Math.min(t + sec, h.to) * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · ${money(h, (d as { value: number }).value)} · ${n} trade${n === 1 ? '' : 's'}`;
          }}
        />
      )}
    </>
  );
}

function LiquidityChart({ pool, h }: { pool: DefiPool; h: DefiHistory }) {
  const [days, setDays] = useState<number>(7);
  const points = useMemo(() => joinSlots(h.slots.filter((s) => s.value !== null && s.t >= h.to - days * DAY), days === 1 ? SLOT : HOUR), [h, days]);
  const data = useMemo(() => points.map((s): Drawn => ({ time: tz(s.t), value: s.value! })), [points]);
  const last = pool.usd ?? points[points.length - 1]?.value ?? 0;
  const change = moved(points[0]?.value ?? 0, points[points.length - 1]?.value ?? 0, (n) => money(h, n));
  const period = days === 1 ? '24 hours' : span(h);
  return (
    <>
      <Head label="In the pool now" value={money(h, last)} note={`${change.note} in ${period}`} tone={change.tone}>
        <Choice label="Period" options={PERIODS} value={days} onChange={setDays} />
      </Head>
      {points.length < 2 ? (
        <Empty>Nothing was traded, added or taken out for {period}: the pool held the same all the time.</Empty>
      ) : (
        <Plot kind="line" data={data} color={ACCENT} times format={(v) => money(h, v)} describe={(d) => `${when(untz(Number(d.time)))} · ${money(h, (d as { value: number }).value)}`} />
      )}
    </>
  );
}

const VIEW_BARS = 120;
/** How the liquidity of a concentrated pool is spread over the prices. */
function DepthChart({ pool }: { pool: DefiPool }) {
  const c = pool.curve!;
  const [steps, setSteps] = useState<DepthStep[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const start = isAlike(pool) ? 200 : 5000; // ticks to each side: about 2%, or 40% down and 65% up
  const [view, setView] = useState({ half: start, shift: 0 });
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    call<DepthStep[]>({ type: 'defiDepth', pool: pool.pool }, { passive: true }).then(
      (s) => live && (setSteps(s), setError(null)),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // a deposit or a withdrawal changes it, and so does every new price
  }, [pool.pool, c.active, c.tick, attempt]);
  const decimals = decimalsOf(pool);
  const [low, high] = [c.tick + view.shift - view.half, c.tick + view.shift + view.half];
  const bars = useMemo(() => (steps ? depthBars(steps, low, high, Math.min(VIEW_BARS, Math.max(8, Math.floor((high - low) / c.spacing)))) : []), [steps, low, high, c.spacing]);
  if (!steps)
    return error ? (
      <div className="flex h-[280px] flex-col items-center justify-center gap-3">
        <ErrorNote error={error} />
        <Button variant="secondary" onClick={() => (setError(null), setAttempt((n) => n + 1))}>
          Try again
        </Button>
      </div>
    ) : (
      <Empty>
        <Spinner /> <span className="ml-2">reading the price ranges…</span>
      </Empty>
    );

  const [t0, t1] = pool.tokens;
  const unit = flipped ? `${t0.code} per ${t1.code}` : `${t1.code} per ${t0.code}`;
  const price = (tick: number) => (flipped ? 1 / priceAt(tick, decimals) : priceAt(tick, decimals));
  const now = flipped ? 1 / priceNow(c, decimals) : priceNow(c, decimals);
  /** what the liquidity between two ticks holds */
  const holds = (from: number, to: number) =>
    steps.reduce(
      (sum, s) => {
        const [a, b] = [Math.max(s.from, from), Math.min(s.to, to)];
        if (a >= b) return sum;
        const x = rangeAmounts(s.liquidity, c.sqrt, [a, b]);
        return [sum[0] + x[0] / 10 ** decimals[0], sum[1] + x[1] / 10 ** decimals[1]];
      },
      [0, 0],
    );
  const text = (x: number[]) => {
    const parts = x.flatMap((n, i) => (n > 0 ? [`${chartNumber(n)} ${pool.tokens[i].code}`] : []));
    return `${parts.join(' + ') || 'nothing'}${t0.price !== null && t1.price !== null && parts.length ? ` (${usdCompact(x[0] * t0.price + x[1] * t1.price)})` : ''}`;
  };
  const near = holds(c.tick - 198, c.tick + 198); // 2% is 198 ticks
  const nearUsd = t0.price !== null && t1.price !== null ? near[0] * t0.price + near[1] * t1.price : null;
  const order = flipped ? [...bars].reverse() : bars;
  const top = Math.max(...bars.map((b) => b.liquidity), 1e-9);
  const place = (tick: number) => ((flipped ? high - tick : tick - low) / (high - low)) * 100;
  const mark = place(c.tick);
  const over = at !== null ? order[at] : null;
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(Math.min(order.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * order.length))));
  };
  const zoom = (f: number) => setView((v) => ({ ...v, half: Math.min(200_000, Math.max(c.spacing * 4, v.half * f)) }));
  const move = (dir: number) => setView((v) => ({ ...v, shift: v.shift + (flipped ? -dir : dir) * v.half * 0.5 }));
  const button = 'rounded-full px-2.5 py-1 text-[12.5px] text-mute hover:text-ink';
  return (
    <>
      <Head label="Within 2% of the price now" value={nearUsd !== null ? usdCompact(nearUsd) : text(near)} note={`price now ${priceText(now)} ${unit}`}>
        <button type="button" aria-label="Turn the prices round" title="Turn the prices round" onClick={() => setFlipped((v) => !v)} className={`${group} px-3 py-1.5 text-[12.5px] text-mute hover:text-ink`}>
          ⇄
        </button>
        <div className={group} role="group" aria-label="Move and zoom">
          <button type="button" className={button} aria-label="Lower prices" onClick={() => move(-1)}>
            ‹
          </button>
          <button type="button" className={button} aria-label="Higher prices" onClick={() => move(1)}>
            ›
          </button>
          <button type="button" className={button} aria-label="Show more prices" onClick={() => zoom(2)}>
            −
          </button>
          <button type="button" className={button} aria-label="Show fewer prices" onClick={() => zoom(0.5)}>
            +
          </button>
          <button type="button" className={button} onClick={() => setView({ half: start, shift: 0 })}>
            Reset
          </button>
        </div>
      </Head>
      <div className="flex flex-col gap-2">
        <div className="min-h-4 font-mono text-[11.5px] text-mute">{over ? `${priceText(price(flipped ? over.to : over.from))} to ${priceText(price(flipped ? over.from : over.to))} ${unit} · ${text(holds(over.from, over.to))}` : 'Point at the chart to see what waits at a price.'}</div>
        <div className="relative h-[250px] w-full" onPointerMove={onMove} onPointerLeave={() => setAt(null)}>
          <svg viewBox={`0 0 ${order.length} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" role="img" aria-label={`Liquidity by price around ${priceText(now)} ${unit}`}>
            {order.map((b, i) => {
              const tall = (b.liquidity / top) * 88;
              return b.liquidity > 0 && <rect key={i} x={i + 0.06} width={0.88} y={100 - tall} height={tall} fill={ACCENT} opacity={i === at ? 1 : (b.from + b.to) / 2 < c.tick ? 0.38 : 0.62} />;
            })}
          </svg>
          {mark >= 0 && mark <= 100 && (
            <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-ink/70" style={{ left: `${mark}%` }}>
              <span className={`absolute top-0 text-[11px] whitespace-nowrap text-soft ${mark > 70 ? 'right-1.5' : 'left-1.5'}`}>price now</span>
            </div>
          )}
        </div>
        <div className="flex justify-between border-t border-line pt-1.5 text-[11px] text-mute">
          {[0, 0.25, 0.5, 0.75, 1].map((p) => (
            <span key={p}>{priceText(price(flipped ? high - p * (high - low) : low + p * (high - low)))}</span>
          ))}
        </div>
        <p className="text-[12px] text-mute">
          The taller a bar, the more liquidity works at that price. {flipped ? 'Right' : 'Left'} of the price it waits as {t1.code}, {flipped ? 'left' : 'right'} of it as {t0.code}.
        </p>
      </div>
    </>
  );
}

export function PoolCharts({ pool, day }: { pool: DefiPool; day: DefiDay | null }) {
  const [tab, setTab] = useState<Tab>('price');
  const [h, setH] = useState<DefiHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const read = (days: number) => call<DefiHistory>({ type: 'defiHistory', pool: pool.pool, days }, { passive: true }).then((x) => live && setH(x));
    // the last day is there at once, the rest of the week takes some seconds in a busy pool
    void read(1)
      .then(() => read(3))
      .then(() => read(7))
      .catch((e: Error) => live && setError(e.message))
      .finally(() => live && setMore(false));
    const t = setInterval(() => document.visibilityState === 'visible' && void read(7).catch(() => undefined), 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [pool.pool, attempt]);
  const tabs = TABS.filter(([k]) => k !== 'depth' || pool.curve);
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-line" role="tablist" aria-label="Charts">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 pb-2 text-[13.5px] ${tab === k ? 'border-accent font-semibold text-ink' : 'border-transparent text-mute hover:text-ink'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'depth' && pool.curve ? (
        <DepthChart pool={pool} />
      ) : h ? (
        <>
          {tab === 'price' ? <PriceChart pool={pool} h={h} /> : tab === 'volume' ? <VolumeChart h={h} day={day} /> : <LiquidityChart pool={pool} h={h} />}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-mute">
            {more ? (
              <>
                <Spinner /> reading the rest of the week…
              </>
            ) : (
              <>
                From the pool's own events on the ledger, which public nodes keep for 7 days.
                {!h.complete && ` Only ${span(h)} could be read right now.`}
                {h.todaysPrices && tab !== 'price' && " Dollar amounts are at today's prices."}
              </>
            )}
            <span className="ml-auto shrink-0 text-[11px] text-mute">
              <ChartCredit />
            </span>
          </p>
        </>
      ) : error ? (
        <div className="flex h-[320px] flex-col items-center justify-center gap-3">
          <ErrorNote error={error} />
          <Button variant="secondary" onClick={() => (setError(null), setMore(true), setAttempt((n) => n + 1))}>
            Try again
          </Button>
        </div>
      ) : (
        <Empty>
          <Spinner /> <span className="ml-2">reading the pool's trades…</span>
        </Empty>
      )}
    </Card>
  );
}
