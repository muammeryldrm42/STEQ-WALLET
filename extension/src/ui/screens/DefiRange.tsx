import { useState } from 'react';
import type { DefiDay, DefiPool } from '../../lib/messages';
import { fullRange, inRange, isFullRange, priceAt, priceNow, rangeAmounts, rangeLiquidity, rangeOf, type Range } from '../../../../core/range-math.mjs';
import { Field, inputClass } from '../components';

export const decimalsOf = (p: DefiPool) => [p.tokens[0].decimals, p.tokens[1].decimals] as const;
export const priceText = (n: number) => n.toLocaleString('en-US', { maximumSignificantDigits: 4 });
const per = (p: DefiPool) => `${p.tokens[1].code} per ${p.tokens[0].code}`;
const yearly = (n: number) => (n < 0.01 ? 'under 0.01%' : `about ${n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : 0 })}%`);

/** "0.0994 to 0.1215 USDC per XLM" */
export function rangeText(p: DefiPool, ticks: Range) {
  if (p.curve && isFullRange(ticks, p.curve.spacing)) return 'every price';
  const [min, max] = ticks.map((t) => priceText(priceAt(t, decimalsOf(p))));
  return `${min} to ${max} ${per(p)}`;
}

type Choice = { kind: 'around'; pct: number } | { kind: 'full' } | { kind: 'own'; ticks: Range } | { kind: 'custom'; min: string; max: string };

/** Two tokens worth about the same, which hardly move against each other. */
export const isAlike = (p: DefiPool) => p.tokens.every((t) => t.price !== null) && Math.abs(p.tokens[0].price! / p.tokens[1].price! - 1) < 0.02;

/** The price range that is being chosen. `ticks` is null while the two typed prices are no range. */
export function useRange(pool: DefiPool) {
  const steps = isAlike(pool) ? [1, 2, 5] : [10, 25, 50];
  const [choice, setChoice] = useState<Choice>({ kind: 'around', pct: steps[1] });
  const c = pool.curve;
  let ticks: Range | null = null;
  if (c) {
    const now = priceNow(c, decimalsOf(pool));
    if (choice.kind === 'full') ticks = fullRange(c.spacing);
    else if (choice.kind === 'own') ticks = choice.ticks;
    else if (choice.kind === 'around') ticks = rangeOf(now * (1 - choice.pct / 100), now * (1 + choice.pct / 100), c.spacing, decimalsOf(pool));
    else {
      // a price left empty is no limit on that side
      const [lowest, highest] = fullRange(c.spacing).map((t) => priceAt(t, decimalsOf(pool)));
      ticks = rangeOf(choice.min.trim() && Number(choice.min) !== 0 ? Number(choice.min) : lowest, choice.max.trim() ? Number(choice.max) : highest, c.spacing, decimalsOf(pool));
    }
  }
  return { choice, setChoice, ticks, steps };
}

export function RangePicker({ pool, range }: { pool: DefiPool; range: ReturnType<typeof useRange> }) {
  const { choice, setChoice, ticks, steps } = range;
  const c = pool.curve!;
  const now = priceNow(c, decimalsOf(pool));
  const own = (pool.mine?.ranges ?? []).filter((r) => !isFullRange(r.ticks, c.spacing));
  const shown = (i: 0 | 1) => (choice.kind === 'custom' ? (i === 0 ? choice.min : choice.max) : ticks ? (isFullRange(ticks, c.spacing) ? '' : priceAt(ticks[i], decimalsOf(pool)).toLocaleString('en-US', { maximumSignificantDigits: 6, useGrouping: false })) : '');
  const chip = (on: boolean) => `rounded-lg border px-2 py-1.5 text-xs font-semibold ${on ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute hover:border-faint hover:text-ink'}`;
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-ink">Price range</span>
        <span className="text-mute">
          now {priceText(now)} {per(pool)}
        </span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {steps.map((pct) => (
          <button key={pct} type="button" aria-pressed={choice.kind === 'around' && choice.pct === pct} className={chip(choice.kind === 'around' && choice.pct === pct)} onClick={() => setChoice({ kind: 'around', pct })}>
            ±{pct}%
          </button>
        ))}
        <button type="button" aria-pressed={choice.kind === 'full'} className={chip(choice.kind === 'full')} onClick={() => setChoice({ kind: 'full' })}>
          Full
        </button>
      </div>
      {own.map((r) => (
        <button key={r.ticks.join()} type="button" aria-pressed={choice.kind === 'own' && choice.ticks.join() === r.ticks.join()} className={`${chip(choice.kind === 'own' && choice.ticks.join() === r.ticks.join())} text-left`} onClick={() => setChoice({ kind: 'own', ticks: r.ticks })}>
          Yours: {rangeText(pool, r.ticks)}
        </button>
      ))}
      <div className="grid grid-cols-2 gap-2">
        {([0, 1] as const).map((i) => (
          <Field key={i} label={i === 0 ? 'Lowest price' : 'Highest price'}>
            <input
              className={inputClass}
              inputMode="decimal"
              placeholder={i === 0 ? '0' : 'no limit'}
              aria-label={i === 0 ? 'Lowest price' : 'Highest price'}
              value={shown(i)}
              onChange={(e) => {
                const v = e.target.value.replace(',', '.');
                setChoice({ kind: 'custom', min: i === 0 ? v : shown(0), max: i === 1 ? v : shown(1) });
              }}
            />
          </Field>
        ))}
      </div>
      {!ticks ? (
        <p className="text-xs text-warn">Enter two prices, the lower one first.</p>
      ) : isFullRange(ticks, c.spacing) ? (
        <p className="text-xs leading-relaxed text-mute">Works at every price, like an ordinary pool.</p>
      ) : (
        <p className={`text-xs leading-relaxed ${inRange(c.tick, ticks) ? 'text-mute' : 'text-warn'}`}>
          {inRange(c.tick, ticks) ? 'Works' : 'The price is outside now, so it earns nothing until it gets there. Works'} from {rangeText(pool, ticks)}: the pool allows prices in steps of {(c.spacing / 100).toLocaleString('en-US')}%.
        </p>
      )}
    </div>
  );
}

/** What this range would earn at the pace of the last day, for as long as the price stays inside. */
export function RangeEstimate({ pool, day, ticks, amounts }: { pool: DefiPool; day: DefiDay | null; ticks: Range; amounts: [bigint, bigint] | null }) {
  const c = pool.curve!;
  const [a, b] = pool.tokens;
  if (!inRange(c.tick, ticks) || a.price === null || b.price === null) return null;
  const worthOf = (x: readonly number[]) => (x[0] / 10 ** a.decimals) * a.price! + (x[1] / 10 ** b.decimals) * b.price!;
  const mix = rangeAmounts(1, c.sqrt, ticks);
  // nothing typed yet: as if it were one dollar, which is too little to thin out the others' shares
  const units = amounts ? amounts.map(Number) : mix.map((x) => x / worthOf(mix));
  const worth = worthOf(units);
  const liquidity = rangeLiquidity(units, c.sqrt, ticks);
  if (!(worth > 0) || !(liquidity > 0)) return null;
  const fees = day?.usd != null && day.hours > 0 ? ((day.usd * (pool.feePct / 100) * (pool.keepsPct / 100) * ((365 * 24) / day.hours) * (liquidity / (c.active + liquidity))) / worth) * 100 : null;
  const aqua = pool.aquaPerDay && c.aquaUsd ? ((Number(pool.aquaPerDay) * 365 * c.aquaUsd * (liquidity / (c.rewarded + liquidity))) / worth) * 100 : null;
  if (fees === null && aqua === null) return null;
  return (
    <p className="text-xs leading-relaxed text-mute">
      At today's pace, while the price stays inside: {[fees !== null && `${yearly(fees)} a year in fees`, aqua !== null && `${yearly(aqua)} in AQUA`].filter(Boolean).join(' and ')}. It changes all the time.
    </p>
  );
}
