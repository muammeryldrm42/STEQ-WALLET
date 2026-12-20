import { useEffect, useMemo, useRef, useState } from 'react';
import { AreaSeries, CandlestickSeries, ColorType, createChart, CrosshairMode, LineStyle, type IChartApi, type ISeriesApi, type MouseEventParams, type UTCTimestamp } from 'lightweight-charts';
import { autoInterval, buildCandles, candleSlots, CANDLE_INTERVALS, MAX_CANDLE_SLOTS } from '../../../../core/candles.mjs';

// Charts by TradingView Lightweight Charts (Apache-2.0, https://www.tradingview.com/), drawn from the
// token's own on-chain trades: the price after every trade, grouped into candles of the chosen size.

type Point = { t: number; price: number };
type Prefs = { mode: 'line' | 'candles'; interval: number | 'auto'; metric: 'mcap' | 'price' };
const DEFAULTS: Prefs = { mode: 'line', interval: 'auto', metric: 'mcap' };

function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem('steq.chart') ?? 'null');
    if (!v || typeof v !== 'object') return DEFAULTS;
    return {
      mode: v.mode === 'candles' ? 'candles' : 'line',
      interval: CANDLE_INTERVALS.some((i) => i.sec === v.interval) ? v.interval : 'auto',
      metric: v.metric === 'price' ? 'price' : 'mcap',
    };
  } catch {
    return DEFAULTS;
  }
}
function savePrefs(p: Prefs) {
  try {
    localStorage.setItem('steq.chart', JSON.stringify(p));
  } catch {
    // not kept, that is fine
  }
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
/** A number for the chart: compact for big ones, and 0.0₅123 for tiny prices. */
export function chartNumber(v: number): string {
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  if (a >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 0.001) return v.toPrecision(4).replace(/0+$/, '');
  // 0.000001234 -> 0.0₅1234
  const zeros = Math.floor(-Math.log10(a)) - 1;
  const digits = Math.round(a * 10 ** (zeros + 4)).toString().slice(0, 4).replace(/0+$/, '') || '0';
  const sub = String(zeros)
    .split('')
    .map((d) => SUB[Number(d)])
    .join('');
  return `${v < 0 ? '-' : ''}0.0${sub}${digits}`;
}

// The chart draws in UTC; shifting by the local offset makes its axis read in local time.
const tz = (t: number) => (t - new Date(t * 1000).getTimezoneOffset() * 60) as UTCTimestamp;
const untz = (t: number) => t + new Date(t * 1000).getTimezoneOffset() * 60;

const COLORS = { up: '#3ddc97', down: '#f87171', text: '#8a94a3', grid: 'rgba(138,148,163,0.08)', line: '#262b33', label: '#181c22' };

export function LaunchChart({ points, quoteUsd, code, supply }: { points: Point[]; quoteUsd: number | null; code: string; supply: number }) {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const set = (p: Partial<Prefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    savePrefs(next);
  };
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const [hover, setHover] = useState<{ t: number; o?: number; h?: number; l?: number; c: number } | null>(null);

  const usd = quoteUsd !== null;
  // market value of the whole supply, or the price of one token, in USD when known
  const mult = (prefs.metric === 'mcap' ? supply : 1) * (quoteUsd ?? 1);
  const unit = (v: number) => (usd ? `$${chartNumber(v)}` : `${chartNumber(v)} ${code}`);
  const offered = useMemo(() => CANDLE_INTERVALS.filter((i) => candleSlots(points, i.sec) <= MAX_CANDLE_SLOTS), [points]);
  const sec = prefs.interval !== 'auto' && offered.some((i) => i.sec === prefs.interval) ? prefs.interval : autoInterval(points);
  const candles = useMemo(
    () => buildCandles(points, sec).map((c) => ({ time: tz(c.t), open: c.open * mult, high: c.high * mult, low: c.low * mult, close: c.close * mult })),
    [points, sec, mult],
  );

  // the change over the last 24 hours (or since the first trade shown, for a younger chart)
  const last = points.length ? points[points.length - 1].price * mult : 0;
  const dayAgo = Date.now() / 1000 - 86400;
  let base = points.length ? points[0].price * mult : 0;
  for (const p of points) if (p.t <= dayAgo) base = p.price * mult;
  const change = base > 0 ? (last / base - 1) * 100 : 0;
  const upColor = change >= 0 ? COLORS.up : COLORS.down;

  useEffect(() => {
    const el = box.current;
    if (!el || points.length < 2) return;
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: COLORS.text, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: COLORS.grid }, horzLines: { color: COLORS.grid } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderVisible: false, timeVisible: sec < 86400, secondsVisible: false, rightOffset: 2, fixLeftEdge: true, lockVisibleTimeRangeOnResize: true },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: COLORS.text, width: 1, style: LineStyle.Dashed, labelBackgroundColor: COLORS.label },
        horzLine: { color: COLORS.text, width: 1, style: LineStyle.Dashed, labelBackgroundColor: COLORS.label },
      },
      localization: { priceFormatter: (v: number) => unit(v) },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    });
    chart.current = c;
    const lo = Math.min(...candles.map((k) => k.low).filter((v) => v > 0));
    const priceFormat = { type: 'custom' as const, formatter: (v: number) => unit(v), minMove: Math.max(10 ** (Math.floor(Math.log10(lo || 1)) - 4), 1e-15) };
    let series: ISeriesApi<'Area'> | ISeriesApi<'Candlestick'>;
    if (prefs.mode === 'candles') {
      series = c.addSeries(CandlestickSeries, { upColor: COLORS.up, downColor: COLORS.down, borderVisible: false, wickUpColor: COLORS.up, wickDownColor: COLORS.down, priceFormat, priceLineStyle: LineStyle.Dashed });
      series.setData(candles);
    } else {
      series = c.addSeries(AreaSeries, {
        lineColor: upColor,
        lineWidth: 2,
        topColor: `${upColor}55`,
        bottomColor: `${upColor}00`,
        priceFormat,
        priceLineStyle: LineStyle.Dashed,
        crosshairMarkerRadius: 4,
        crosshairMarkerBorderColor: '#0a0c0f',
        lastPriceAnimation: 1,
      });
      series.setData(candles.map((k) => ({ time: k.time, value: k.close })));
    }
    c.timeScale().fitContent();
    const onMove = (e: MouseEventParams) => {
      const d = e.time !== undefined ? e.seriesData.get(series) : undefined;
      if (!d) return setHover(null);
      if ('open' in d) setHover({ t: untz(Number(e.time)), o: d.open, h: d.high, l: d.low, c: d.close });
      else if ('value' in d) setHover({ t: untz(Number(e.time)), c: d.value });
    };
    c.subscribeCrosshairMove(onMove);
    return () => {
      c.unsubscribeCrosshairMove(onMove);
      c.remove();
      chart.current = null;
    };
  }, [candles, prefs.mode, upColor, usd, code]);

  if (points.length < 2) return <div className="flex h-[300px] items-center justify-center text-[13px] text-mute">No trades yet: the chart starts with the first trade.</div>;

  const pill = (on: boolean) => `rounded-full px-3 py-1 text-[12.5px] transition-colors ${on ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`;
  const group = 'flex items-center gap-0.5 rounded-full border border-line bg-bg p-0.5';
  const when = (t: number) => new Date(t * 1000).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const shown = hover ?? (prefs.mode === 'candles' ? { t: untz(candles[candles.length - 1].time), o: candles[candles.length - 1].open, h: candles[candles.length - 1].high, l: candles[candles.length - 1].low, c: candles[candles.length - 1].close } : null);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col">
          <span className="text-[11.5px] text-mute">{prefs.metric === 'mcap' ? 'Market value' : 'Price'}</span>
          <span className="font-display text-[28px] leading-tight font-semibold tracking-tight">{unit(last)}</span>
          <span className="text-[12.5px] font-medium" style={{ color: upColor }}>
            {change >= 0 ? '+' : ''}
            {change.toFixed(2)}% 24h
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className={group}>
            <button type="button" className={pill(prefs.metric === 'mcap')} onClick={() => set({ metric: 'mcap' })}>
              MC
            </button>
            <button type="button" className={pill(prefs.metric === 'price')} onClick={() => set({ metric: 'price' })}>
              Price
            </button>
          </div>
          <div className={group}>
            <button type="button" className={pill(prefs.mode === 'line')} onClick={() => set({ mode: 'line' })}>
              Line
            </button>
            <button type="button" className={pill(prefs.mode === 'candles')} onClick={() => set({ mode: 'candles' })}>
              Candles
            </button>
          </div>
          <div className={group}>
            {offered.map((i) => (
              <button key={i.sec} type="button" className={pill(sec === i.sec)} onClick={() => set({ interval: i.sec })}>
                {i.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex h-4 items-center gap-3 font-mono text-[11.5px] text-mute">
        {shown && (
          <>
            <span>{when(shown.t)}</span>
            {shown.o !== undefined ? (
              <>
                <span>
                  O <b className="font-medium text-ink">{unit(shown.o)}</b>
                </span>
                <span>
                  H <b className="font-medium text-ink">{unit(shown.h!)}</b>
                </span>
                <span>
                  L <b className="font-medium text-ink">{unit(shown.l!)}</b>
                </span>
                <span>
                  C <b className="font-medium" style={{ color: shown.c >= shown.o ? COLORS.up : COLORS.down }}>{unit(shown.c)}</b>
                </span>
              </>
            ) : (
              <b className="font-medium text-ink">{unit(shown.c)}</b>
            )}
          </>
        )}
      </div>
      <div ref={box} className="h-[320px] w-full" />
    </div>
  );
}
