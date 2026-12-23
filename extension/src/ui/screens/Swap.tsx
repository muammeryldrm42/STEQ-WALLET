import { useEffect, useState } from 'react';
import { call, type AssetBalance, type LaunchData, type LaunchPool, type MarketPreview, type SwapPreview } from '../../lib/messages';
import { amountText, Button, ErrorNote, Field, inputClass, Modal, ShieldBadge, TxLink, WarnNote } from '../components';
import { assetItem, fromUnits, type Item, LP, lpItem, lpKey, PercentChoice, TokenPicker, toUnits, Worth } from './TokenPicker';

const EMPTY = 'No token matches. Only tokens with a working route on Soroswap, Aquarius, SushiSwap v3 or Curve, and STEQ launchpad tokens, are listed.';

const QUICK_BPS = [10, 50, 100];
const MAX_BPS = 500;

function SlippagePicker({ bps, onChange }: { bps: number; onChange: (bps: number) => void }) {
  const isQuick = QUICK_BPS.includes(bps);
  const [custom, setCustom] = useState(isQuick ? '' : String(bps / 100));
  const [customError, setCustomError] = useState<string | null>(null);

  // The saved slippage arrives after the first render; show it in the custom box if it is not a preset.
  useEffect(() => {
    if (!QUICK_BPS.includes(bps) && Math.round(Number(custom) * 100) !== bps) setCustom(String(bps / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bps]);

  function applyCustom(text: string) {
    setCustom(text);
    const pct = Number(text.replace(',', '.'));
    if (!text) return setCustomError(null);
    if (!Number.isFinite(pct) || pct <= 0) return setCustomError('enter a percentage above 0');
    if (pct * 100 > MAX_BPS) return setCustomError('maximum is 5%');
    setCustomError(null);
    onChange(Math.round(pct * 100));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        {QUICK_BPS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => {
              setCustom('');
              setCustomError(null);
              onChange(q);
            }}
            className={`h-9 flex-1 rounded-lg border text-[13px] font-medium ${bps === q && !custom ? 'border-accent bg-accent/15 text-accent' : 'border-line2 bg-bg text-soft hover:text-ink'}`}
          >
            {q / 100}%
          </button>
        ))}
        <div className={`flex h-9 flex-1 items-center rounded-lg border px-2 ${custom ? 'border-accent' : 'border-line2'} bg-bg`}>
          <input
            aria-label="Custom slippage in percent"
            className="w-full bg-transparent text-right text-[13px] outline-none"
            inputMode="decimal"
            placeholder="Custom"
            value={custom}
            onChange={(e) => applyCustom(e.target.value)}
          />
          <span className="pl-0.5 text-[13px] text-mute">%</span>
        </div>
      </div>
      {customError && <span className="text-xs text-bad">{customError}</span>}
      {!customError && bps > 100 && <span className="text-xs text-warn">High slippage: you may get up to {bps / 100}% less than quoted.</span>}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="text-mute">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

export function Swap({
  assets,
  explorer,
  network,
  onClose,
  onSwapped,
  initialFrom,
}: {
  assets: AssetBalance[];
  explorer: string;
  network: string;
  onClose: () => void;
  onSwapped: () => void;
  initialFrom?: string;
}) {
  const codes = assets.map((a) => a.code);
  const first = initialFrom && (codes.includes(initialFrom) || initialFrom.startsWith(LP)) ? initialFrom : (codes[0] ?? 'XLM');
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(first === 'XLM' ? (codes.find((c) => c !== 'XLM') ?? 'USDC') : 'XLM');
  // STEQ launchpad tokens: the ones the vault holds are listed, the rest come up in search
  const [launch, setLaunch] = useState<LaunchData | null>(null);
  const [lpPreview, setLpPreview] = useState<MarketPreview | null>(null);
  useEffect(() => {
    call<LaunchData>({ type: 'launchpad' }).then(setLaunch, () => setLaunch(null));
  }, []);
  const pools = (launch?.pools ?? []).filter((p) => !p.spam || BigInt(p.holdingUnits || '0') > 0n);
  const poolOf = (key: string) => (key.startsWith(LP) ? pools.find((p) => lpKey(p) === key) : undefined);
  const quoteKey = (p: LaunchPool) => `lpq:${p.quote}`;
  const quoteItem = (p: LaunchPool): Item => ({ key: quoteKey(p), code: p.quoteCode, name: `${p.quoteCode}, to trade ${p.symbol}`, amount: launch?.quotes.find((q) => q.sac === p.quote)?.balance ?? '0', decimals: 7, price: p.quoteUsd, sac: p.quote });
  const baseItems = assets.map(assetItem);
  const heldPools = pools.filter((p) => BigInt(p.holdingUnits || '0') > 0n);
  const items = [...baseItems, ...heldPools.map(lpItem)];
  const extra = pools.filter((p) => BigInt(p.holdingUnits || '0') === 0n).map(lpItem);
  const lpFrom = poolOf(from);
  const lpTo = poolOf(to);
  const lpPool = lpFrom ?? lpTo;
  // the side paired with a launchpad token is its quote asset, shown with the balance the launchpad sees
  const shownItems = lpPool ? [...items, quoteItem(lpPool)] : items;
  const itemOf = (key: string) => shownItems.find((i) => i.key === key) ?? (poolOf(key) ? lpItem(poolOf(key)!) : undefined);
  const otherDefault = (not: string) => (not === 'XLM' ? (codes.find((c) => c !== 'XLM') ?? 'USDC') : 'XLM');
  /** Picks `key` on one side and keeps the pair tradable: a launchpad token only trades against its quote asset. */
  function pick(side: 'from' | 'to', key: string) {
    const other = side === 'from' ? to : from;
    const setSide = side === 'from' ? setFrom : setTo;
    const setOther = side === 'from' ? setTo : setFrom;
    setAmount('');
    const pool = poolOf(key);
    if (pool) {
      setSide(key);
      setOther(quoteKey(pool));
      return;
    }
    const otherPool = poolOf(other);
    if (otherPool) {
      const sac = key.startsWith('lpq:') ? key.slice(4) : assets.find((a) => a.code === key)?.sac;
      if (sac === otherPool.quote) return setSide(quoteKey(otherPool));
      setSide(key);
      setOther(otherDefault(key));
      return;
    }
    if (key.startsWith('lpq:')) return;
    if (key === other) setOther(side === 'from' ? from : to);
    setSide(key);
  }
  const [amount, setAmountText] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  // typing, flipping or changing a token clears the highlighted percent button
  const setAmount = (text: string) => (setAmountText(text), setPct(null));
  const [bps, setBps] = useState(50);
  const [preview, setPreview] = useState<SwapPreview | null>(null);
  const [ack, setAck] = useState(false);
  const [hash, setHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const fromItem = itemOf(from);

  useEffect(() => {
    call<number>({ type: 'getSlippage' })
      .then(setBps)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!preview || hash) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [preview, hash]);

  const secondsLeft = preview ? Math.max(0, Math.ceil((preview.expiresAt - now) / 1000)) : 0;
  const expired = preview !== null && secondsLeft === 0;

  function flip() {
    setFrom(to);
    setTo(from);
    setAmount('');
  }

  async function quote() {
    setBusy(true);
    setError(null);
    setAck(false);
    try {
      if (lpPool) {
        // a launchpad token: bought or sold on its curve, or on its STEQ DEX pair once graduated
        setLpPreview(await call<MarketPreview>({ type: 'prepareLaunch', action: lpFrom ? 'sell' : 'buy', token: lpPool.token, amount, slippageBps: bps }));
        return;
      }
      const p = await call<SwapPreview>({ type: 'quoteSwap', from, to, amount, slippageBps: bps });
      setNow(Date.now());
      setPreview(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      setHash(await call<string>({ type: 'confirmSwap', id: preview.id, acknowledged: ack }));
      onSwapped();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmLp() {
    if (!lpPreview) return;
    setBusy(true);
    setError(null);
    try {
      setHash(await call<string>({ type: 'confirmLaunch', id: lpPreview.id }));
      onSwapped();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (hash && lpPreview && lpPool) {
    return (
      <Modal title="Swapped" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-good/15 text-good">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5L20 7" />
            </svg>
          </span>
          <p className="font-display text-xl font-semibold">
            {amount} {fromItem?.code} → {itemOf(to)?.code}
          </p>
          <p className="text-[13px] text-soft">{lpFrom ? 'Sold' : 'Bought'} on the STEQ launchpad, signed with ML-DSA-87</p>
          <TxLink explorer={explorer} hash={hash} />
          <Button className="mt-2 w-full" onClick={onClose}>
            Done
          </Button>
        </div>
      </Modal>
    );
  }

  if (lpPreview) {
    return (
      <Modal title="Review swap" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5 rounded-xl bg-bg p-4 text-[13px]">
            <span className="font-display text-base font-semibold">{lpPreview.title}</span>
            {lpPreview.details.map((d) => (
              <Row key={d.label} label={d.label}>
                <span className="[overflow-wrap:anywhere] text-soft">{d.value}</span>
              </Row>
            ))}
            <Row label="Max network fee (courier)">{lpPreview.feeXlm} XLM · usually lower</Row>
          </div>
          <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-mute">Your vault authorizes exactly</span>
              <ShieldBadge />
            </div>
            {lpPreview.calls.map((c, i) => (
              <code key={i} className="text-[12.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-soft">
                {c}
              </code>
            ))}
          </div>
          {lpPreview.warnings.map((w, i) => (
            <WarnNote key={i}>{w}</WarnNote>
          ))}
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setLpPreview(null)} disabled={busy}>
              Back
            </Button>
            <Button className="flex-1" onClick={confirmLp} busy={busy}>
              Sign and swap
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (hash && preview) {
    return (
      <Modal title="Swapped" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-good/15 text-good">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5L20 7" />
            </svg>
          </span>
          <p className="font-display text-xl font-semibold">
            {preview.amountIn} {preview.fromCode} → {preview.toCode}
          </p>
          <p className="text-[13px] text-soft">
            at least {preview.minOut} {preview.toCode} received in your vault, signed with ML-DSA-87
          </p>
          <TxLink explorer={explorer} hash={hash} />
          <Button className="mt-2 w-full" onClick={onClose}>
            Done
          </Button>
        </div>
      </Modal>
    );
  }

  if (preview) {
    const impactClass = preview.impactPct > 5 ? 'text-bad' : preview.impactPct > 1 ? 'text-warn' : '';
    return (
      <Modal title="Review swap" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 rounded-xl bg-bg p-4">
            <span className="text-xs text-mute">You pay</span>
            <span className="font-display text-xl font-semibold">
              {preview.amountIn} {preview.fromCode}
            </span>
            <span className="mt-2 text-xs text-mute">You receive (expected)</span>
            <span className="font-display text-xl font-semibold">
              {preview.expectedOut} {preview.toCode}
            </span>
            <span className="text-xs text-mute">
              minimum {preview.minOut} {preview.toCode} at {preview.slippagePct}% slippage
            </span>
          </div>
          <div className="flex flex-col gap-1.5 rounded-xl border border-line p-3">
            <Row label="Rate">
              1 {preview.fromCode} = {preview.rate} {preview.toCode}
            </Row>
            <Row label="Price impact">
              <span className={impactClass}>{preview.impactPct < 0.01 ? '< 0.01' : preview.impactPct.toFixed(2)}%</span>
            </Row>
            <Row label="Oracle check">
              {preview.oracle ? `${preview.oracle.deviationPct > 0 ? '-' : '+'}${Math.abs(preview.oracle.deviationPct).toFixed(2)}% vs ${preview.oracle.source}` : 'not available'}
            </Row>
            <Row label="Route">
              {preview.venue ?? 'Soroswap'}{preview.route && preview.route.length ? `: ${preview.route.join(' → ')}` : ''} ({network})
            </Row>
            <Row label="Max network fee (courier)">{preview.feeXlm} XLM · usually lower</Row>
          </div>
          {preview.oracle?.feeds && (
            <details className="rounded-xl border border-line p-3 text-[13px]">
              <summary className="cursor-pointer text-xs text-mute">Oracle feeds used for the price check</summary>
              <div className="mt-2 flex flex-col gap-2">
                {preview.oracle.feeds.map((f) => (
                  <div key={f.code} className="flex flex-col gap-1">
                    <span className="font-medium">
                      {f.code} ≈ ${f.usd !== null ? f.usd.toPrecision(5) : '?'} <span className="text-mute">(median)</span>
                    </span>
                    {f.sources.map((s) => (
                      <span key={s.name} className={`flex justify-between gap-3 text-xs ${s.used ? 'text-soft' : 'text-mute line-through'}`}>
                        <span>{s.name}</span>
                        <span>
                          ${s.usd.toPrecision(5)} · {s.ageMin < 120 ? `${s.ageMin} min` : `${Math.round(s.ageMin / 60)} h`} old{s.used ? '' : ' (stale, ignored)'}
                        </span>
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </details>
          )}
          <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-mute">Your vault authorizes exactly</span>
              <ShieldBadge />
            </div>
            {preview.calls.map((c, i) => (
              <code key={i} className="text-[12.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-soft">
                {c}
              </code>
            ))}
          </div>
          {preview.warnings.map((w, i) => (
            <WarnNote key={i}>{w}</WarnNote>
          ))}
          {preview.needsAck && (
            <label className="flex items-start gap-2 text-[13px] text-soft">
              <input type="checkbox" className="mt-0.5 accent-[#5EEAD4]" checked={ack} onChange={(e) => setAck(e.target.checked)} />I understand the warning above and want to swap anyway.
            </label>
          )}
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setPreview(null)} disabled={busy}>
              Back
            </Button>
            {expired ? (
              <Button className="flex-1" onClick={quote} busy={busy}>
                Refresh quote
              </Button>
            ) : (
              <Button className="flex-1" onClick={confirm} busy={busy} disabled={preview.needsAck && !ack}>
                Sign and swap · {secondsLeft}s
              </Button>
            )}
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Swap" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void quote();
        }}
      >
        <Field
          label="You pay"
          hint={
            fromItem && (
              <button type="button" className="text-accent" onClick={() => setAmount(fromItem.amount)}>
                Max {fromItem.amount} {fromItem.code}
              </button>
            )
          }
        >
          <div className="flex gap-2">
            <input aria-label="Amount to pay" className={`${inputClass} min-w-0 flex-1`} inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} />
            <TokenPicker label="Token to pay" value={from} items={shownItems} extra={extra} exclude={undefined} empty={EMPTY} onPick={(v) => pick('from', v)} />
          </div>
          <Worth amount={amount} price={fromItem?.price} />
        </Field>
        <div className="-mt-2">
          <PercentChoice
            units={toUnits(fromItem?.amount ?? '0', fromItem?.decimals)}
            active={pct}
            onPick={(p, u) => {
              setAmount(fromUnits(u, fromItem?.decimals));
              setPct(p);
            }}
          />
        </div>
        <div className="-my-2 flex justify-center">
          <button type="button" aria-label="Flip tokens" title="Flip tokens" onClick={flip} className="flex h-9 w-9 items-center justify-center rounded-full border border-line2 bg-card text-accent hover:bg-bg">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
            </svg>
          </button>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-mute">You receive</span>
          <TokenPicker label="Token to receive" value={to} items={shownItems} extra={extra} empty={EMPTY} onPick={(v) => pick('to', v)} />
        </div>
        <div role="group" aria-label="Max slippage" className="flex flex-col gap-1.5">
          <span className="text-xs text-mute">Max slippage</span>
          <SlippagePicker bps={bps} onChange={setBps} />
        </div>
        {lpPool && (
          <p className="text-xs text-mute">
            {lpPool.symbol} is a STEQ launchpad token: it trades only against {lpPool.quoteCode}, {lpPool.graduated ? 'on its STEQ DEX pair' : 'on its curve until it graduates'}.
            {lpPool.spam ? ` ${lpPool.spam}` : ''}
          </p>
        )}
        <ErrorNote error={error} />
        <Button type="submit" busy={busy} disabled={!(Number(amount) > 0) || from === to}>
          Get quote
        </Button>
        <p className="text-center text-xs text-mute">
          {lpPool ? 'Priced by the STEQ launchpad contract.' : `${network === 'mainnet' ? 'Best quote from Soroswap, Aquarius, SushiSwap v3 and Curve.' : 'Quotes from the Soroswap router.'} A quote is valid for 30 seconds.`}
        </p>
      </form>
    </Modal>
  );
}
