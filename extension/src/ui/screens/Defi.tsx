import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { call, type DefiAction, type DefiData, type DefiDay, type DefiPool, type DefiPosition, type MarketPreview } from '../../lib/messages';
import { matchingAmounts, mostAmounts } from '../../../../core/pool-math.mjs';
import { matchingInRange, mostInRange, rangeAmounts, type Range } from '../../../../core/range-math.mjs';
import { pageOf } from '../../../../core/paging.mjs';
import { amountText, Button, Card, ErrorNote, Field, inputClass, Pages, short, Spinner, usd } from '../components';
import { Freshness, usePage } from '../usePage';
import { Review, SlippageChoice, usdCompact } from './Launchpad';
import { RangeEstimate, RangePicker, rangeText, useRange } from './DefiRange';
import { PoolCharts } from './PoolCharts';
import { TokenBadge } from './Tabs';
import { fromUnits, toUnits } from './TokenPicker';

const pct = (n: number) => `${n.toLocaleString('en-US', { maximumSignificantDigits: 3 })}%`;
/** Yearly figures are estimates: two decimals are plenty. */
const yearly = (n: number) => (n < 0.01 ? 'under 0.01%' : `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`);
const aYear = (n: number) => `${n < 0.01 ? '' : 'about '}${yearly(n)} a year`;
const name = (p: DefiPool) => p.tokens.map((t) => t.code).join('/');
/** 7.19M, 801K, 12.5 */
const compact = (amount: string) => {
  const n = Number(amount);
  return n >= 10_000 ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 }) : amountText(amount);
};
const KIND = { standard: 'Volatile pool', stable: 'Stable pool', concentrated: 'Concentrated pool' } as const;
const CATEGORIES = [
  ['all', 'All'],
  ['stable', 'Stable'],
  ['standard', 'Volatile'],
  ['concentrated', 'Concentrated'],
] as const;
/** "1 XLM + 0.11 USDC"; what lies outside its price range is one of the two only. */
const both = (p: DefiPool, amounts: readonly string[], text = amountText) => {
  const some = amounts.some((a) => Number(a) > 0);
  return amounts.flatMap((a, i) => (Number(a) > 0 || !some ? [`${text(a)} ${p.tokens[i].code}`] : [])).join(' + ');
};
/** What traders paid in, one token or both. */
const traded = (p: DefiPool, day: DefiDay) =>
  day.volume
    .map((v, i) => (Number(v) > 0 ? `${compact(v)} ${p.tokens[i].code}` : ''))
    .filter(Boolean)
    .join(' + ');
/** What there is to collect, or null. */
const toClaim = (p: DefiPool) => {
  const m = p.mine;
  if (!m) return null;
  const fees = p.tokens.map((t, i) => [m.ranges.reduce((sum, r) => sum + Number(r.fees[i]), 0), t.code] as const).filter(([n]) => n > 0);
  const list = [...fees.map(([n, code]) => `${amountText(String(n))} ${code}`), ...(Number(m.aqua) > 0 ? [`${amountText(m.aqua)} AQUA`] : []), ...m.extra.map((x) => `${amountText(x.amount)} ${x.code}`)];
  return list.length ? list.join(' + ') : null;
};

function PairBadge({ pool, size = 30 }: { pool: DefiPool; size?: number }) {
  return (
    <span className="flex shrink-0 items-center">
      <TokenBadge code={pool.tokens[0].code} size={size} />
      <span className="rounded-full ring-2 ring-card" style={{ marginLeft: -size * 0.3 }}>
        <TokenBadge code={pool.tokens[1].code} size={size} />
      </span>
    </span>
  );
}

/** Prepares a call, shows it for review, signs and sends it. */
function useDefiAction(onDone: () => void) {
  const [preview, setPreview] = useState<MarketPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ hash: string; summary: string } | null>(null);
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return {
    preview,
    setPreview,
    busy,
    error,
    hash: sent?.hash ?? null,
    summary: sent?.summary ?? '',
    prepare: (a: DefiAction) => attempt(async () => setPreview(await call<MarketPreview>({ type: 'prepareDefi', ...a }))),
    confirm: () => attempt(async () => setSent(await call<{ hash: string; summary: string }>({ type: 'confirmDefi', id: preview!.id }))),
    reset: () => {
      setPreview(null);
      setSent(null);
      setError(null);
    },
    onDone,
  };
}

const POOLS_PER_PAGE = 10;

export function Defi({ explorer, network, onSwap }: { explorer: string; network: string; onSwap: (code: string) => void }) {
  const { data, old, error, load } = usePage<DefiData>('defi', network);
  const [days, setDays] = useState<Record<string, DefiDay> | null | 'failed'>(null);
  const [at, setAt] = useState({ key: '', page: 1 });
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number][0]>('all');
  const [onlyHeld, setOnlyHeld] = useState(false);
  const [showSmall, setShowSmall] = useState(false);

  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && void load(true), 30_000);
    return () => clearInterval(t);
  }, [load, network]);
  // without prices (testnet) the list has no use for the trades
  const priced = Boolean(data?.pools.some((p) => p.usd !== null));
  useEffect(() => {
    setDays(null);
    if (!priced) return;
    let live = true;
    const read = () =>
      call<Record<string, DefiDay>>({ type: 'defiDays' }, { passive: true }).then(
        (d) => live && setDays(d),
        () => live && setDays((now) => now ?? 'failed'),
      );
    void read();
    const t = setInterval(() => document.visibilityState === 'visible' && void read(), 10 * 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [priced, network]);

  if (error && !data)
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
        <span>Reading Aquarius' pools from the ledger…</span>
      </div>
    );

  const pool = data.pools.find((p) => p.pool === open);
  const term = q.trim().toLowerCase();
  const holds = (p: DefiPool) => p.tokens.every((t) => Number(t.balance) > 0);
  const found = data.pools.filter((p) => (category === 'all' || p.kind === category) && (!onlyHeld || holds(p)) && (!term || name(p).toLowerCase().includes(term) || p.tokens.some((t) => t.code.toLowerCase().includes(term))));
  const small = found.filter((p) => p.small && !p.mine);
  const shown = showSmall ? found : found.filter((p) => !small.includes(p));
  // the search and the buttons go through every pool, whatever page it is on; the largest are on the first
  const listed = `${term}|${category}|${onlyHeld}|${showSmall}`;
  const pools = pageOf(shown, POOLS_PER_PAGE, at, listed);
  const mine = data.pools.filter((p) => p.mine);
  const tradesOf = (p: DefiPool) => (days && days !== 'failed' ? days[p.pool] : undefined);

  return (
    <div className="flex flex-col gap-7">
      <nav className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen(null)} className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-bg">
          <TokenBadge code="AQUA" size={18} />
          Aquarius
        </button>
        <span className="ml-auto text-xs text-mute">
          Straight from your vault, no STEQ contract in between · Aquarius router{' '}
          <a className="font-mono hover:underline" href={`${explorer}/contract/${data.router}`} target="_blank" rel="noreferrer">
            {short(data.router, 6, 6)}
          </a>
        </span>
      </nav>
      <Freshness old={old} error={error} onRetry={() => void load()} />

      {pool ? (
        <PoolPage key={pool.pool} pool={pool} explorer={explorer} network={network} onBack={() => setOpen(null)} onChanged={() => void load()} onSwap={onSwap} />
      ) : (
        <>
          <section className="flex flex-col gap-1.5 rounded-2xl border border-accent/30 bg-accent/5 p-5">
            <h2 className="font-display text-2xl font-semibold">Earn from trades with a quantum-safe vault</h2>
            <p className="max-w-3xl text-[13.5px] leading-relaxed text-soft">
              Put two tokens into an Aquarius pool. Every trade in it pays a fee, and part of that fee goes to everyone who is in the pool. You can take your share out at any time. Adding, taking out and claiming are each signed by your vault
              with ML-DSA-87.
            </p>
          </section>

          {mine.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="font-display text-xl font-semibold">Your liquidity</h2>
              <PoolTable
                head={['Pool', 'Your tokens in it', 'Value', 'To claim', '']}
                rows={mine.map((p) => ({
                  key: p.pool,
                  open: () => setOpen(p.pool),
                  cells: [
                    <PoolName key="n" pool={p} />,
                    p.mine!.amounts.some((a) => Number(a) > 0) ? (
                      <span key="t" className="flex flex-col">
                        {both(p, p.mine!.amounts)}
                        {p.mine!.ranges.some((r) => !r.active) && <span className="text-[11.5px] text-warn">{p.mine!.ranges.every((r) => !r.active) ? 'out of range: earns nothing now' : 'partly out of range'}</span>}
                      </span>
                    ) : (
                      <span key="t" className="text-mute">nothing any more</span>
                    ),
                    p.mine!.usd === null ? '–' : (usd(p.mine!.usd) ?? '–'),
                    <span key="c" className={toClaim(p) ? 'font-semibold text-good' : 'text-mute'}>
                      {toClaim(p) ?? (p.aquaPerDay ? 'nothing yet' : '–')}
                    </span>,
                    'Manage →',
                  ],
                }))}
              />
            </section>
          )}

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold">Pools</h2>
              <input className={`${inputClass} mr-auto h-9 max-w-xs text-[13px]`} placeholder="Search a token" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search pools" />
              <button type="button" aria-pressed={onlyHeld} onClick={() => setOnlyHeld((v) => !v)} className={`rounded-full border px-3 py-1.5 text-xs ${onlyHeld ? 'border-accent bg-accent/10 font-semibold text-ink' : 'border-line text-mute hover:text-ink'}`}>
                Only what I hold
              </button>
            </div>
            <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-card p-1" role="group" aria-label="Kind of pool">
              {CATEGORIES.map(([k, label]) => (
                <button key={k} type="button" aria-pressed={category === k} onClick={() => setCategory(k)} className={`rounded-lg px-3.5 py-1.5 text-[13px] ${category === k ? 'bg-accent font-semibold text-bg' : 'text-soft hover:text-ink'}`}>
                  {label}
                </button>
              ))}
            </div>
            {category === 'concentrated' && (
              <p className="max-w-3xl text-[12.5px] leading-relaxed text-soft">
                Here you choose between which two prices your tokens work. A narrow range earns more while the price is inside, and nothing once it has left. Its trading fees are claimed separately.
              </p>
            )}
            {shown.length === 0 ? (
              <Card className="p-8 text-center text-[13.5px] text-mute">
                {onlyHeld && !term ? 'Your vault does not hold both tokens of any of these pools yet. Swap some of one token for another first.' : 'No pool matches.'}
              </Card>
            ) : (
              <PoolTable
                head={priced ? ['Pool', 'In the pool', 'Fee per trade', 'Traded in 24 hours', 'Earns a year, about', ''] : ['Pool', 'In the pool', 'Fee per trade', 'AQUA rewards', '']}
                rows={pools.items.map((p) => ({
                  key: p.pool,
                  open: () => setOpen(p.pool),
                  cells: [
                    <PoolName key="n" pool={p} />,
                    <span key="a" className="flex flex-col">
                      {p.usd !== null && <span className="font-semibold">{usdCompact(p.usd)}</span>}
                      <span className={p.usd !== null ? 'text-[11.5px] text-mute' : ''}>{both(p, p.tokens.map((t) => t.inPool), compact)}</span>
                    </span>,
                    pct(p.feePct),
                    ...(priced
                      ? [
                          tradesOf(p)?.usd != null ? usdCompact(tradesOf(p)!.usd!) : <span key="t" className="text-mute">{days === null && !p.small ? '…' : '–'}</span>,
                          <Earns key="e" pool={p} day={tradesOf(p)} waiting={days === null && !p.small} />,
                        ]
                      : [p.aquaPerDay ? `${compact(p.aquaPerDay)} AQUA a day` : <span key="r" className="text-mute">none</span>]),
                    p.paused ? 'Paused' : p.mine ? 'Manage →' : 'Add →',
                  ],
                }))}
              />
            )}
            <Pages page={pools.page} count={pools.count} onPage={(page) => setAt({ key: listed, page })} label="Pages of pools" />
            {small.length > 0 && (
              <button type="button" className="self-start text-xs text-mute hover:text-ink" onClick={() => setShowSmall((v) => !v)}>
                {showSmall ? 'Hide' : 'Show'} {small.length} pool{small.length === 1 ? '' : 's'} with less than $1,000 in {small.length === 1 ? 'it' : 'them'}
              </button>
            )}
            {priced && (
              <p className="max-w-3xl text-xs leading-relaxed text-mute">
                What a pool earns is an estimate: the last day's trades and today's AQUA rewards, stretched over a year. Both change every day, and when the two prices drift apart that can cost more than a pool earns. For a concentrated pool it is the average of everything in it: what you get depends on your price range.
              </p>
            )}
            <p className="max-w-3xl text-xs leading-relaxed text-mute">
              Aquarius (aqua.network) is a separate protocol: its contracts hold what you add, and STEQ has no control over them. Shown here are its pools of two tokens that STEQ lists, stable ones only when
              both are meant to be worth the same. The wallet reads all of this from the ledger itself.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

function PoolName({ pool }: { pool: DefiPool }) {
  return (
    <span className="flex items-center gap-3">
      <PairBadge pool={pool} />
      <span className="flex flex-col">
        <span className="text-[14px] font-semibold">{name(pool)}</span>
        <span className="text-[11.5px] text-mute">{KIND[pool.kind]}</span>
      </span>
    </span>
  );
}

const dayOf = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** What trading fees and AQUA come to for the liquidity in a pool. Extra rewards end on a date, so they are not in the sum. */
function Earns({ pool, day, waiting }: { pool: DefiPool; day?: DefiDay; waiting: boolean }) {
  const fees = day?.feesYearPct ?? null;
  const aqua = pool.aquaYearPct;
  if (fees === null && aqua === null) return <span className="text-mute">{waiting ? '…' : '–'}</span>;
  return (
    <span className="flex flex-col">
      <span className="font-semibold">{yearly((fees ?? 0) + (aqua ?? 0))}</span>
      {(fees === null || aqua !== null) && (
        <span className="text-[11.5px] text-mute">
          {fees === null ? (waiting ? 'fees …' : 'fees unknown') : `${yearly(fees)} fees`} + {yearly(aqua ?? 0)} AQUA
        </span>
      )}
      {pool.extra.map((x) => (
        <span key={x.code} className="text-[11.5px] text-good">
          and {x.code} until {dayOf(x.until)}
        </span>
      ))}
    </span>
  );
}

function PoolTable({ head, rows }: { head: string[]; rows: { key: string; open: () => void; cells: ReactNode[] }[] }) {
  return (
    <Card className="relative overflow-x-auto p-0">
      <table className="w-full min-w-[640px] text-[13px]">
        <thead className="text-left text-[11.5px] text-mute">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="px-4 py-2.5 font-normal">
                {h || <span className="sr-only">Open</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="cursor-pointer border-t border-line hover:bg-card2/40" onClick={r.open}>
              {r.cells.map((c, i) => (
                <td key={i} className={`px-4 py-2.5 ${i === r.cells.length - 1 ? 'text-right' : ''}`}>
                  {i === r.cells.length - 1 ? (
                    <button type="button" className="text-[12.5px] font-semibold whitespace-nowrap text-accent" onClick={(e) => (e.stopPropagation(), r.open())}>
                      {c}
                    </button>
                  ) : (
                    c
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11.5px] text-mute">{label}</span>
      <span className="text-[14px] font-semibold">{children}</span>
    </div>
  );
}

function PoolPage({ pool, explorer, network, onBack, onChanged, onSwap }: { pool: DefiPool; explorer: string; network: string; onBack: () => void; onChanged: () => void; onSwap: (code: string) => void }) {
  const [day, setDay] = useState<DefiDay | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    call<Record<string, DefiDay>>({ type: 'defiDays', pool: pool.pool }, { passive: true }).then(
      (d) => live && setDay(d[pool.pool] ?? 'failed'),
      () => live && setDay('failed'),
    );
    return () => {
      live = false;
    };
  }, [pool.pool]);
  const m = pool.mine;
  const keeps = (pool.feePct * pool.keepsPct) / 100;
  return (
    <div className="flex flex-col gap-5">
      <button type="button" onClick={onBack} className="self-start text-[13px] text-mute hover:text-ink">
        ← All pools
      </button>
      <div className="grid gap-6 lg:grid-cols-[1fr_380px] lg:items-start">
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-3.5">
            <PairBadge pool={pool} size={44} />
            <div className="flex flex-col">
              <h2 className="font-display text-2xl font-semibold">{name(pool)}</h2>
              <span className="text-[12.5px] text-mute">
                Aquarius {KIND[pool.kind].toLowerCase()} ·{' '}
                <a className="font-mono hover:underline" href={`${explorer}/contract/${pool.pool}`} target="_blank" rel="noreferrer">
                  {short(pool.pool, 6, 6)}
                </a>
              </span>
            </div>
          </div>

          <Card className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 sm:grid-cols-3">
            <Fact label="In the pool">
              {pool.usd !== null && <span className="block">{usdCompact(pool.usd)}</span>}
              <span className={pool.usd !== null ? 'text-[12px] font-normal text-soft' : ''}>{both(pool, pool.tokens.map((t) => t.inPool), compact)}</span>
            </Fact>
            <Fact label="Fee per trade">
              <span className="block">{pct(pool.feePct)}</span>
              <span className="text-[12px] font-normal text-soft">{pct(keeps)} goes to the liquidity</span>
            </Fact>
            <Fact label="Traded in the last 24 hours">
              {day === null ? (
                <span className="flex items-center gap-2 text-[12.5px] font-normal text-mute">
                  <Spinner /> counting trades…
                </span>
              ) : day === 'failed' ? (
                <span className="text-[12.5px] font-normal text-mute">could not be read right now</span>
              ) : (
                <>
                  <span className="block">{day.trades === 0 ? 'nothing' : day.usd !== null ? usdCompact(day.usd) : traded(pool, day)}</span>
                  <span className="text-[12px] font-normal text-soft">
                    {day.trades.toLocaleString('en-US')} trade{day.trades === 1 ? '' : 's'}
                    {day.hours < 23 ? ` in the ${day.hours} hours that could be read` : ''}
                  </span>
                </>
              )}
            </Fact>
            {pool.usd !== null && <Fact label="Fees, at that pace">{day && day !== 'failed' && day.feesYearPct !== null ? aYear(day.feesYearPct) : '–'}</Fact>}
            <Fact label="AQUA rewards">
              {pool.aquaPerDay ? (
                <>
                  <span className="block">{pool.aquaYearPct !== null ? aYear(pool.aquaYearPct) : `${compact(pool.aquaPerDay)} AQUA a day`}</span>
                  {pool.aquaYearPct !== null && <span className="text-[12px] font-normal text-soft">{compact(pool.aquaPerDay)} AQUA a day for the whole pool</span>}
                </>
              ) : (
                <span className="font-normal text-mute">none right now</span>
              )}
            </Fact>
            {pool.extra.map((x) => (
              <Fact key={x.code} label={`${x.code} rewards, until ${dayOf(x.until)}`}>
                <span className="block">{x.yearPct !== null ? aYear(x.yearPct) : `${compact(x.perDay)} ${x.code} a day`}</span>
                {x.yearPct !== null && (
                  <span className="text-[12px] font-normal text-soft">
                    {compact(x.perDay)} {x.code} a day for the whole pool
                  </span>
                )}
              </Fact>
            ))}
          </Card>

          <PoolCharts pool={pool} day={day && day !== 'failed' ? day : null} />

          <Card className="flex flex-col gap-2 p-5 text-[13px] leading-relaxed text-soft">
            <span className="text-[13.5px] font-semibold text-ink">Good to know</span>
            {pool.usd !== null && <p>The yearly figures only stretch the last day's trades and today's rewards over a year. They change all the time, and every new deposit makes the shares of the others smaller.</p>}
            {pool.kind === 'concentrated' ? (
              <>
                <p>
                  Your tokens work only between the two prices you choose. While the price of {pool.tokens[0].code} is inside, you earn a larger part of the fees than in an ordinary pool, the more the narrower the range is. Once it leaves, you earn
                  nothing, and all you have there has turned into the token that lost value against the other. Nothing moves the range for you: you take it out and add it again.
                </p>
                <p>Trading fees do not make your share grow here. They wait for you to claim them, or come along when you take something out.</p>
              </>
            ) : pool.kind === 'stable' ? (
              <p>Both tokens are meant to be worth the same. If one of them loses its value, the pool ends up with mostly that one, and so does everyone in it.</p>
            ) : (
              <p>
                A pool always holds both tokens at equal value. If {pool.tokens[0].code} rises against {pool.tokens[1].code}, it sells some of it along the way: you take out less {pool.tokens[0].code} and more {pool.tokens[1].code} than you put
                in. That can be worth less than if you had just kept both.
              </p>
            )}
            {network === 'testnet' && <p>These are test tokens without a real price, so the page shows no dollar values here.</p>}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {toClaim(pool) && m && <ClaimCard pool={pool} mine={m} explorer={explorer} onDone={onChanged} />}
          <LiquidityCard pool={pool} day={day && day !== 'failed' ? day : null} explorer={explorer} onDone={onChanged} onSwap={onSwap} />
        </div>
      </div>
    </div>
  );
}

function ClaimCard({ pool, mine, explorer, onDone }: { pool: DefiPool; mine: DefiPosition; explorer: string; onDone: () => void }) {
  const act = useDefiAction(onDone);
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done={`${act.summary}.`} />
      </Card>
    );
  const rows: { key: string; ask: DefiAction; text: string; note: string }[] = [
    ...mine.ranges
      .filter((r) => r.fees.some((f) => Number(f) > 0))
      .map((r) => ({ key: r.ticks.join(), ask: { action: 'claimFees' as const, pool: pool.pool, range: r.ticks }, text: pool.tokens.map((t, i) => (Number(r.fees[i]) > 0 ? `${amountText(r.fees[i])} ${t.code}` : '')).filter(Boolean).join(' + '), note: `trading fees, ${rangeText(pool, r.ticks)}` })),
    ...(Number(mine.aqua) > 0 ? [{ key: 'aqua', ask: { action: 'claim' as const, pool: pool.pool }, text: `${amountText(mine.aqua)} AQUA`, note: 'from Aquarius' }] : []),
    ...(mine.extra.length ? [{ key: 'extra', ask: { action: 'claimExtra' as const, pool: pool.pool }, text: mine.extra.map((x) => `${amountText(x.amount)} ${x.code}`).join(' + '), note: 'extra rewards of this pool' }] : []),
  ];
  return (
    <Card className="flex flex-col gap-3 p-5">
      <span className="text-[13.5px] font-semibold">To claim</span>
      {rows.map((r) => (
        <div key={r.key} className="flex items-center justify-between gap-3">
          <span className="flex flex-col">
            <span className="text-[14px] font-semibold text-good">{r.text}</span>
            <span className="text-[11.5px] text-mute">{r.note}</span>
          </span>
          <Button variant="secondary" className="min-h-9 px-3 text-xs" busy={act.busy} onClick={() => void act.prepare(r.ask)}>
            Claim
          </Button>
        </div>
      ))}
      <ErrorNote error={act.error} />
    </Card>
  );
}

function LiquidityCard({ pool, day, explorer, onDone, onSwap }: { pool: DefiPool; day: DefiDay | null; explorer: string; onDone: () => void; onSwap: (code: string) => void }) {
  const m = pool.mine;
  const inside = Boolean(m) && m!.amounts.some((a) => Number(a) > 0);
  const [chosen, setMode] = useState<'add' | 'remove'>('add');
  const mode = inside ? chosen : 'add'; // after everything was taken out there is only adding
  /** the token that was typed; the other one follows from the pool's ratio */
  const [typed, setTyped] = useState<{ token: 0 | 1; amount: string }>({ token: 0, amount: '' });
  const [percent, setPercent] = useState<number | null>(null);
  const [out, setOut] = useState(100);
  const [slip, setSlip] = useState(50);
  // a concentrated pool: the range to add to, and which of the vault's own ranges to take out of
  const range = useRange(pool);
  const [from, setFrom] = useState<string | null>(null);
  const ranges = m?.ranges ?? [];
  const taking = ranges.find((r) => r.ticks.join() === from) ?? ranges[0];
  const act = useDefiAction(() => {
    setMode(mode);
    setTyped({ token: 0, amount: '' });
    setPercent(null);
    onDone();
  });
  if (act.preview)
    return (
      <Card className="p-5">
        <Review act={act} explorer={explorer} done={`${act.summary}.`} />
      </Card>
    );

  const t = pool.tokens;
  const reserves = t.map((x) => toUnits(x.inPool, x.decimals)) as [bigint, bigint];
  const balances = t.map((x) => toUnits(x.balance, x.decimals)) as [bigint, bigint];
  const ticks: Range = range.ticks ?? [0, 1];
  /** two typed prices that are no range: nothing can be added yet */
  const noRange = Boolean(pool.curve) && !range.ticks;
  // a range above or below the price takes one of the tokens only
  const takes = pool.curve ? rangeAmounts(1, pool.curve.sqrt, ticks).map((x) => x > 0) : [true, true];
  const most = pool.curve ? mostInRange(pool.curve, ticks, balances) : mostAmounts({ reserves }, balances);
  // a chosen percentage stays that percentage when the range changes; the scarcer token decides, so all of it is really all of it
  const scarce = takes[0] && most[0] === balances[0] ? 0 : 1;
  const entry = percent === null ? typed : { token: scarce as 0 | 1, amount: fromUnits((most[scarce] * BigInt(percent)) / 100n, t[scarce].decimals) };
  const lead: 0 | 1 = takes[entry.token] ? entry.token : entry.token === 0 ? 1 : 0;
  const typedAmount = lead === entry.token ? entry.amount : '';
  const typedUnits = toUnits(typedAmount, t[lead].decimals);
  const amounts = (pool.curve ? matchingInRange(pool.curve, ticks, lead, typedUnits) : null) ?? (pool.curve ? [0n, 0n] : matchingAmounts({ reserves }, lead, typedUnits));
  const text = (i: 0 | 1) => (i === lead ? typedAmount : typedUnits > 0n ? fromUnits(amounts[i], t[i].decimals) : '');
  const missing = t.filter((_, i) => takes[i] && balances[i] <= 0n);
  // a hair above the balance is rounding: the wallet then adds all of it
  const over = t.find((_, i) => amounts[i] > balances[i] + (i === lead ? 0n : balances[i] / (pool.curve ? 100n : 1_000n)));
  const worth = t.every((x) => x.price !== null) && typedUnits > 0n ? t.reduce((sum, x, i) => sum + Number(fromUnits(amounts[i], x.decimals)) * x.price!, 0) : null;

  return (
    <Card className="flex flex-col gap-3.5 p-5">
      {inside && (
        <div className="flex flex-col gap-0.5">
          <span className="text-[11.5px] text-mute">{m!.pct === null ? 'In this pool' : `Your share: ${pct(m!.pct)} of the pool`}</span>
          <span className="text-[15px] font-semibold">{both(pool, m!.amounts)}</span>
          {m!.usd !== null && <span className="text-xs text-mute">worth about {usd(m!.usd)}</span>}
          {ranges.map((r) => (
            <span key={r.ticks.join()} className="flex flex-wrap items-baseline gap-x-2 pt-1 text-xs">
              <span className={r.active ? 'font-semibold text-good' : 'font-semibold text-warn'}>{r.active ? 'In range' : 'Out of range'}</span>
              <span className="text-soft">{rangeText(pool, r.ticks)}</span>
            </span>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1">
        {(
          [
            ['add', 'Add'],
            ['remove', 'Take out'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" disabled={k === 'remove' && !inside} onClick={() => setMode(k)} className={`rounded-lg py-2 text-sm font-semibold disabled:opacity-40 ${mode === k ? 'bg-card2 text-ink' : 'text-mute'}`}>
            {label}
          </button>
        ))}
      </div>

      {mode === 'add' && pool.curve && !pool.paused && <RangePicker pool={pool} range={range} />}
      {mode === 'add' ? (
        pool.paused ? (
          <p className="text-[13px] text-soft">Aquarius has paused deposits into this pool.</p>
        ) : noRange ? null : missing.length > 0 ? (
          <div className="flex flex-col gap-3">
            <p className="text-[13px] leading-relaxed text-soft">
              {takes.every(Boolean) ? 'This pool takes both tokens at once' : 'This range takes one token now'}, and your vault has no {missing.map((x) => x.code).join(' and no ')}. Get some on the Swap screen first.
            </p>
            <Button variant="secondary" onClick={() => onSwap(t.find((x) => !missing.includes(x))?.code ?? 'XLM')}>
              Open Swap
            </Button>
          </div>
        ) : (
          <>
            {([0, 1] as const).filter((i) => takes[i]).map((i) => (
              <Field key={t[i].sac} label={`${t[i].code} · your vault has ${amountText(t[i].balance)}`}>
                <div className="relative">
                  <input
                    className={`${inputClass} pr-12`}
                    inputMode="decimal"
                    placeholder="0"
                    aria-label={`${t[i].code} to add`}
                    value={text(i)}
                    onChange={(e) => {
                      setTyped({ token: i, amount: e.target.value.replace(',', '.') });
                      setPercent(null);
                    }}
                  />
                  <span className="absolute top-1/2 right-3 -translate-y-1/2">
                    <TokenBadge code={t[i].code} size={22} />
                  </span>
                </div>
              </Field>
            ))}
            <div className="grid grid-cols-4 gap-1.5">
              {[25, 50, 75, 100].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPercent(p)}
                  className={`rounded-lg border py-1.5 text-xs font-semibold ${percent === p ? 'border-accent bg-accent/10 text-ink' : 'border-line text-mute hover:border-faint hover:text-ink'}`}
                >
                  {p}%
                </button>
              ))}
            </div>
            <p className="text-xs leading-relaxed text-mute">
              {takes.every(Boolean) ? (pool.curve ? 'Both amounts follow from the price and the range.' : "Both amounts follow the pool's ratio.") : `Outside the price now, a range takes ${t[lead].code} only.`}{worth !== null && <span className="text-soft"> Together worth {worth < 0.01 ? 'less than $0.01' : `about ${usd(worth)}`}.</span>}
            </p>
            {pool.curve && <RangeEstimate pool={pool} day={day} ticks={ticks} amounts={typedUnits > 0n ? amounts : null} />}
            {over && <p className="text-xs text-warn">That is more {over.code} than your vault has.</p>}
          </>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {ranges.length > 1 && (
            <Field label="Which range">
              <select className={inputClass} value={taking.ticks.join()} onChange={(e) => setFrom(e.target.value)}>
                {ranges.map((r) => (
                  <option key={r.ticks.join()} value={r.ticks.join()}>
                    {rangeText(pool, r.ticks)}
                    {r.active ? '' : ' (out of range)'}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="grid grid-cols-4 gap-1.5">
            {[25, 50, 75, 100].map((v) => (
              <button key={v} type="button" onClick={() => setOut(v)} className={`rounded-lg border py-1.5 text-[13px] ${out === v ? 'border-accent bg-accent/15 text-accent' : 'border-line text-soft'}`}>
                {v}%
              </button>
            ))}
          </div>
          <p className="text-[12.5px] text-soft">
            About{' '}
            {both(
              pool,
              (taking?.amounts ?? m!.amounts).map((a) => String((Number(a) * out) / 100)),
            )}{' '}
            back into your vault{taking?.fees.some((f) => Number(f) > 0) ? ', and all trading fees of this range' : ''}.
          </p>
        </div>
      )}

      {!(mode === 'add' && (pool.paused || missing.length > 0 || noRange)) && (
        <>
          <SlippageChoice bps={slip} onChange={setSlip} />
          <ErrorNote error={act.error} />
          <Button
            busy={act.busy}
            disabled={mode === 'add' && (typedUnits <= 0n || Boolean(over))}
            onClick={() => void act.prepare(mode === 'add' ? { action: 'add', pool: pool.pool, token: lead, amount: typedAmount, slippageBps: slip, ...(pool.curve && { range: ticks }) } : { action: 'remove', pool: pool.pool, percent: out, slippageBps: slip, ...(taking && { range: taking.ticks }) })}
          >
            Review
          </Button>
        </>
      )}
    </Card>
  );
}

/** What this vault has in pools, for the wallet's Assets tab: it is not part of the balance above. */
export function DefiHoldings({ refreshKey, onOpen }: { refreshKey: number; onOpen: () => void }) {
  const [pools, setPools] = useState<DefiPool[]>([]);
  useEffect(() => {
    let live = true;
    call<DefiData>({ type: 'defiMine' }).then(
      (d) => live && setPools(d.pools.filter((p) => p.mine)),
      () => live && setPools([]),
    );
    return () => {
      live = false;
    };
  }, [refreshKey]);
  if (!pools.length) return null;
  return (
    <div className="flex flex-col">
      <span className="pt-2 pb-1 text-xs text-mute">In Aquarius pools, not in the balance above</span>
      {pools.map((p) => (
        <button key={p.pool} type="button" onClick={onOpen} className="flex items-center gap-3 border-b border-line py-2.5 text-left last:border-0">
          <PairBadge pool={p} size={26} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[14px] font-semibold">{name(p)}</span>
            <span className="text-[11.5px] text-mute">{both(p, p.mine!.amounts)}</span>
            {p.mine!.ranges.length > 0 && p.mine!.ranges.every((r) => !r.active) && <span className="text-[11.5px] text-warn">out of range: earns nothing now</span>}
          </span>
          <span className="ml-auto text-right text-[13px] font-semibold">{p.mine!.usd === null ? '' : usd(p.mine!.usd)}</span>
        </button>
      ))}
    </div>
  );
}

export function DefiTeaser({ onOpenFull }: { onOpenFull: () => void }) {
  return (
    <Card className="flex flex-col gap-2 p-4">
      <span className="text-[13.5px] font-semibold">DeFi</span>
      <p className="mb-auto text-[12.5px] text-soft">Add two tokens to an Aquarius pool and earn from its trades.</p>
      <Button variant="secondary" onClick={onOpenFull}>
        Open DeFi
      </Button>
    </Card>
  );
}
