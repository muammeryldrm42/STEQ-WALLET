import { pageNumbers } from '../../../core/paging.mjs';
import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { call } from '../lib/messages';

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex items-center justify-center rounded-lg bg-accent" style={{ width: size, height: size }}>
      <svg width={size * 0.7} height={size * 0.7} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <path
          d="M36 11H18Q12 11 12 17V18Q12 24 18 24H30Q36 24 36 30V31Q36 37 30 37H12"
          stroke="#0A0C0F"
          strokeWidth={size < 24 ? 7.5 : 6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <Logo />
      <span className="font-display text-lg font-bold tracking-[0.06em]">STEQ</span>
    </span>
  );
}

export function ShieldBadge({ label = 'ML-DSA-87' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-xl bg-accent/12 px-2.5 py-1 text-[11.5px] font-semibold text-accent">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
      {label}
    </span>
  );
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-bg hover:brightness-110',
  secondary: 'border border-line2 bg-card2 text-ink hover:border-faint',
  ghost: 'text-soft hover:text-ink',
  danger: 'border border-bad/40 bg-bad/10 text-bad hover:bg-bad/20',
};

export function Button({
  children,
  variant = 'primary',
  className = '',
  busy = false,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition ${VARIANTS[variant]} ${className}`}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />;
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-card ${className}`}>{children}</div>;
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs text-mute">{label}</span>
      {children}
      {hint && <span className="text-xs text-mute">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'h-11 w-full rounded-xl border border-line2 bg-bg px-3 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none';

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-[13px] [overflow-wrap:anywhere] text-bad">
      {error}
    </p>
  );
}

export function WarnNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-warn/40 bg-warn/8 px-3 py-2 text-[12.5px] leading-relaxed [overflow-wrap:anywhere] text-warn">{children}</p>;
}

export function short(addr: string, head = 5, tail = 5) {
  return addr.length > head + tail + 1 ? `${addr.slice(0, head)}…${addr.slice(-tail)}` : addr;
}

/** Address with the first and last characters emphasised (against address poisoning). */
export function AddressText({ value }: { value: string }) {
  return (
    <span className="font-mono text-[12.5px] break-all">
      <b className="text-accent">{value.slice(0, 6)}</b>
      <span className="text-mute">{value.slice(6, -6)}</span>
      <b className="text-accent">{value.slice(-6)}</b>
    </span>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="shrink-0 text-[12.5px] font-semibold whitespace-nowrap text-accent hover:brightness-125"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

/** How long copied recovery words stay on the clipboard. */
const SEED_CLIPBOARD_MS = 30_000;
let wipeTimer: number | undefined;

/** Empties the clipboard. Chrome only lets a focused page write to it, so from the background it waits for the user to come back. */
async function wipeClipboard() {
  try {
    await navigator.clipboard.writeText('');
  } catch {
    window.addEventListener('focus', () => void wipeClipboard(), { once: true });
  }
}

/** The green button under recovery words, at the right. `children` go to its left. */
export function CopySeed({ phrase, children }: { phrase: string; children?: ReactNode }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <div className="flex flex-col gap-2 text-[12px] text-mute">
      <div className="flex items-center justify-between gap-3">
        <span>{children}</span>
        <button
          type="button"
          className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl bg-good px-4 text-[13.5px] font-semibold text-bg transition hover:brightness-110"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(phrase);
              window.clearTimeout(wipeTimer);
              wipeTimer = window.setTimeout(() => void wipeClipboard(), SEED_CLIPBOARD_MS);
              setState('copied');
            } catch {
              setState('failed');
            }
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={state === 'copied' ? 'M5 12.5l4.5 4.5L19 7.5' : 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM16 8V4a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3'} />
          </svg>
          {state === 'copied' ? 'Copied' : 'Copy Seed'}
        </button>
      </div>
      {state !== 'idle' && (
        <p role="status" className="leading-relaxed">
          {state === 'copied'
            ? 'STEQ clears the clipboard after 30 seconds, or when you come back to this window after that. Other programs can read it until then.'
            : 'The browser did not allow copying. Write the words down instead.'}
        </p>
      )}
    </div>
  );
}

export function Qr({ value, size = 168 }: { value: string; size?: number }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void QRCode.toString(value, { type: 'svg', margin: 1, color: { dark: '#0A0C0F', light: '#FFFFFF' } }).then(setSvg);
  }, [value]);
  return (
    <div
      className="overflow-hidden rounded-xl bg-white p-2"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`QR code for ${value}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function Modal({ title, onClose, onBack, children }: { title: string; onClose: () => void; onBack?: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-bg/85 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md rounded-2xl border border-line bg-card p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-2">
          {onBack && (
            <button type="button" aria-label="Back" className="-ml-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-mute hover:text-ink" onClick={onBack}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
          )}
          <h2 className={`font-display text-lg font-semibold ${onBack ? 'mr-auto' : ''}`}>{title}</h2>
          <button type="button" aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:text-ink" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function TxLink({ explorer, hash, label = 'View on explorer', noFee = false }: { explorer: string; hash: string; label?: string; noFee?: boolean }) {
  const [fee, setFee] = useState<string | null>(null);
  useEffect(() => {
    if (noFee) return;
    call<string | null>({ type: 'txFee', hash }).then(setFee, () => setFee(null));
  }, [hash, noFee]);
  return (
    <span className="inline-flex flex-col items-center gap-0.5">
      <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" className="text-[12.5px] font-semibold text-accent hover:underline">
        {label}
      </a>
      {fee && <span className="text-[11.5px] text-mute">Network fee paid: {fee} XLM</span>}
    </span>
  );
}

export function usd(n: number | null | undefined) {
  if (n === null || n === undefined) return null;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}

/** Unit price: two decimals above $1, otherwise enough significant digits to mean something. */
export function priceText(n: number | null | undefined) {
  if (n === null || n === undefined) return null;
  if (n >= 1) return usd(n);
  return '$' + n.toLocaleString('en-US', { maximumSignificantDigits: 3 });
}

/**
 * Display amount: thousands separators, at most 4 decimals. Below 0.01 four digits that count instead, so that
 * 0.0000335 BTC never reads as 0 BTC. Exact values stay in send forms.
 */
export function amountText(amount: string) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return amount;
  return n.toLocaleString('en-US', n !== 0 && Math.abs(n) < 0.01 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 4 });
}

/** Page numbers under a list, at most ten at a time. Nothing when everything fits on one page. */
export function Pages({ page, count, onPage, label }: { page: number; count: number; onPage: (page: number) => void; label: string }) {
  if (count < 2) return null;
  const step = 'flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-[13px] text-mute hover:text-ink disabled:opacity-35';
  return (
    <nav className="flex flex-wrap items-center justify-center gap-1" aria-label={label}>
      <button type="button" className={step} aria-label="Previous page" disabled={page === 1} onClick={() => onPage(page - 1)}>
        ‹
      </button>
      {pageNumbers(page, count).map((n) => (
        <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === page ? 'page' : undefined} className={n === page ? 'h-8 min-w-8 rounded-lg bg-accent px-2 text-[13px] font-semibold text-bg' : step} onClick={() => onPage(n)}>
          {n}
        </button>
      ))}
      <button type="button" className={step} aria-label="Next page" disabled={page === count} onClick={() => onPage(page + 1)}>
        ›
      </button>
    </nav>
  );
}
