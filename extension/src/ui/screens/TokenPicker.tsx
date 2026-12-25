import { useState } from 'react';
import type { AssetBalance, CourierLaunchToken, LaunchPool, OtherToken, UnlistedAsset } from '../../lib/messages';
import { amountText, inputClass, short, usd } from '../components';
import { TokenBadge } from './Tabs';

/** A launchpad token in the token lists: keyed by its contract so a ticker can never stand in for a real asset. */
export const LP = 'lp:';
export const lpKey = (p: LaunchPool) => `${LP}${p.token}`;
export type Item = { key: string; code: string; name: string; amount: string; decimals: number; price: number | null; sac?: string; pool?: LaunchPool; /** a launchpad token on the courier */ launch?: CourierLaunchToken; /** a token STEQ does not list */ other?: OtherToken };
export const assetItem = (a: AssetBalance): Item => ({ key: a.code, code: a.code, name: a.name, amount: a.amount, decimals: a.decimals, price: a.price, sac: a.sac });
export const lpItem = (p: LaunchPool): Item => ({ key: lpKey(p), code: p.symbol, name: p.name, amount: p.holding, decimals: 7, price: p.quoteUsd !== null ? p.priceQuote * p.quoteUsd : null, sac: p.token, pool: p });

/** A token STEQ does not list, keyed by its contract: its name is its own claim. */
export const otherItem = (t: OtherToken): Item => ({ key: `xt:${t.contract}`, code: t.code, name: t.name, amount: t.amount, decimals: t.decimals, price: null, sac: t.contract, other: t });

/** A launchpad token that sits on the courier, keyed by its contract. */
export const courierItem = (t: CourierLaunchToken): Item => ({ key: t.token, code: t.symbol, name: t.name, amount: t.amount, decimals: 7, price: t.price, sac: t.token, launch: t });

/** A launchpad or unlisted token's own logo, or its ticker on a plain badge (never a bundled logo of a real asset). */
export function LpBadge({ pool, size }: { pool: { symbol: string; logo?: string | null }; size: number }) {
  if (pool.logo) return <img src={pool.logo} alt="" width={size} height={size} style={{ width: size, height: size }} className="shrink-0 rounded-full object-cover" draggable={false} />;
  return (
    <span style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-full bg-card2 text-[8.5px] font-bold text-soft">
      {pool.symbol.slice(0, 5)}
    </span>
  );
}
export function ItemBadge({ item, size }: { item: Item | undefined; size: number }) {
  if (item?.launch) return <LpBadge pool={item.launch} size={size} />;
  if (item?.pool) return <LpBadge pool={item.pool} size={size} />;
  if (item?.other) return <LpBadge pool={{ symbol: item.other.code }} size={size} />;
  return <TokenBadge code={item?.code ?? '?'} size={size} />;
}

/** Token button that opens a searchable list (code, name, balance). Launchpad tokens you hold are listed; the rest show up when searched. */
export function TokenPicker({
  value,
  items,
  extra,
  exclude,
  label,
  onPick,
  wide = false,
  empty = 'No token matches.',
}: {
  value: string;
  items: Item[];
  extra: Item[];
  exclude?: string;
  label: string;
  onPick: (key: string) => void;
  /** full-width button that also shows the token's name and balance */
  wide?: boolean;
  /** shown when the search finds nothing */
  empty?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const hit = (a: Item) => !term || a.code.toLowerCase().includes(term) || a.name.toLowerCase().includes(term) || a.sac?.toLowerCase() === term;
  // largest balance first, but unlisted tokens always last: one that borrows a real token's name must never stand above it
  const list = [...items, ...(term ? extra : [])].filter(hit).sort((a, b) => Number(Boolean(a.other)) - Number(Boolean(b.other)) || Number(b.amount) - Number(a.amount));
  const cur = [...items, ...extra].find((a) => a.key === value);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => setOpen(true)}
        className={`flex ${wide ? 'h-13 w-full' : 'h-11 w-32'} shrink-0 items-center justify-between gap-2 rounded-xl border border-line2 bg-bg px-2.5 text-[14px] font-semibold hover:border-accent/60`}
      >
        <span className="flex items-center gap-2">
          <ItemBadge item={cur} size={wide ? 30 : 24} />
          {wide ? (
            <span className="flex min-w-0 flex-col text-left leading-tight">
              <span className="truncate">{cur?.code ?? value}</span>
              <span className="truncate text-xs font-normal text-mute">{cur?.name}</span>
            </span>
          ) : (
            <span className="max-w-[64px] truncate">{cur?.code ?? value}</span>
          )}
        </span>
        {wide && cur && <span className="ml-auto text-[13px] font-normal text-soft">{amountText(cur.amount)}</span>}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="dialog" aria-label={label} className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-10" onClick={() => setOpen(false)}>
          <div className="flex max-h-[80vh] w-full max-w-sm flex-col gap-3 rounded-2xl border border-line bg-card p-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="font-semibold">Select a token</span>
              <button type="button" aria-label="Close token list" onClick={() => setOpen(false)} className="text-mute hover:text-ink">
                ✕
              </button>
            </div>
            <input autoFocus className={`${inputClass} shrink-0`} placeholder="Search name or paste address" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="flex flex-col overflow-y-auto">
              {list.map((a) => (
                <li key={a.key}>
                  <button
                    type="button"
                    disabled={a.key === exclude}
                    onClick={() => {
                      onPick(a.key);
                      setOpen(false);
                      setQ('');
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-bg disabled:opacity-40"
                  >
                    <span className="flex items-center gap-3">
                      <ItemBadge item={a} size={32} />
                      <span className="flex flex-col">
                        <span className="flex items-center gap-1.5 font-semibold">
                          {a.code}
                          {(a.pool || a.launch) && <span className="rounded-full border border-line2 px-1.5 py-px text-[10px] font-medium text-mute">Launchpad</span>}
                          {a.other && <span className="rounded-full bg-warn/15 px-1.5 py-px text-[10px] font-medium text-warn">Not listed</span>}
                          {a.pool?.spam && <span className="rounded-full bg-warn/15 px-1.5 py-px text-[10px] font-medium text-warn">Check</span>}
                        </span>
                        <span className="text-xs text-mute">{a.pool ? `${a.name} · trades against ${a.pool.quoteCode}` : a.other ? `${a.name} · ${short(a.other.contract)}` : a.name}</span>
                      </span>
                    </span>
                    <span className="text-[13px] text-soft">{Number(a.amount) > 0 ? amountText(a.amount) : ''}</span>
                  </button>
                </li>
              ))}
              {!list.length && <li className="py-4 text-center text-[13px] text-mute">{empty}</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

/** A decimal amount ("12.5") in the token's smallest units, or 0n if it does not parse. */
export function toUnits(text: string, decimals = 7): bigint {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text.trim());
  if (!m) return 0n;
  return BigInt(m[1] || '0') * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0').slice(0, decimals) || '0');
}
/** Units back to a plain decimal string with no trailing zeros. */
export function fromUnits(u: bigint, decimals = 7): string {
  const one = 10n ** BigInt(decimals);
  const whole = u / one;
  const frac = (u % one).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** 25% / 50% / 75% / 100% of what the vault holds. */
export function PercentChoice({ units, active, onPick }: { units: bigint; active: number | null; onPick: (pct: number, units: bigint) => void }) {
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

/** Token amounts with their logos, for one-line summaries. */
export function TokenAmounts({ items, size = 18 }: { items: Item[]; size?: number }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      {items.map((i) => (
        <span key={i.key} className="flex items-center gap-1.5 whitespace-nowrap">
          <ItemBadge item={i} size={size} />
          {amountText(i.amount)} {i.code}
        </span>
      ))}
    </span>
  );
}
/** A plain code and amount as a list item (the courier's own assets). */
export const plainItem = (a: { code: string; amount: string }): Item => ({ key: a.code, code: a.code, name: a.code, amount: a.amount, decimals: 7, price: null });

/** What a typed amount is worth in dollars, from the price the wallet already shows. Nothing when the token has no price. */
export function Worth({ amount, price }: { amount: string; price: number | null | undefined }) {
  const n = Number(amount);
  if (!(n > 0) || !price) return null;
  const v = n * price;
  return <span className="text-xs text-mute">{v < 0.01 ? 'less than $0.01' : `about ${usd(v)} at the current price`}</span>;
}

/** Classic assets on the courier that STEQ does not list: they stay there, and the user is told so. */
export function UnlistedNote({ assets }: { assets: UnlistedAsset[] }) {
  if (!assets.length) return null;
  const shown = assets.slice(0, 6).map((a) => `${amountText(a.amount)} ${a.code}`);
  const more = assets.length - shown.length;
  return (
    <p className="rounded-xl border border-line bg-card px-4 py-3 text-xs leading-relaxed text-mute [overflow-wrap:anywhere]">
      Also on the courier: <b className="font-medium text-soft">{shown.join(', ')}{more > 0 ? ` and ${more} more` : ''}</b>. STEQ does not list {assets.length === 1 ? 'this asset, so it stays' : 'these assets, so they stay'} on
      the courier address, still yours. To move {assets.length === 1 ? 'it' : 'them'}, open the same words in another Stellar wallet such as Freighter (now Varial).
    </p>
  );
}
