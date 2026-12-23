import { useCallback, useEffect, useState } from 'react';
import { call, type MarketPreview, type SpendingPermission } from '../../lib/messages';
import { AddressText, Button, ErrorNote, ShieldBadge, short, Spinner, TxLink, WarnNote } from '../components';

const host = (origin: string) => origin.replace(/^https?:\/\//, '');

/** Who may take tokens or NFTs from the vault without asking again, with a way to take each permission back. */
export function Permissions({ explorer }: { explorer: string }) {
  const [data, setData] = useState<{ permissions: SpendingPermission[]; complete: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<SpendingPermission | null>(null);
  const [preview, setPreview] = useState<MarketPreview | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    call<{ permissions: SpendingPermission[]; complete: boolean }>({ type: 'permissions' }).then(setData, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function review(p: SpendingPermission) {
    setBusy(true);
    setError(null);
    setPicked(p);
    try {
      setPreview(await call<MarketPreview>({ type: 'prepareRevoke', id: p.id }));
    } catch (e) {
      setError((e as Error).message);
      setPicked(null);
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      setDone(await call<string>({ type: 'confirmRevoke', id: preview!.id }));
      setData((d) => d && { ...d, permissions: d.permissions.filter((p) => p.id !== picked!.id) });
      setPreview(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (preview && picked) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1 rounded-xl bg-bg p-4 text-[13px]">
          <span className="text-xs text-mute">This address can no longer take</span>
          <span className="font-semibold">{picked.what}</span>
          <span className="mt-2 text-xs text-mute">Spender</span>
          <AddressText value={picked.spender} />
          <span className="mt-2 text-xs text-mute">Maximum network fee (paid by courier)</span>
          <span>
            {preview.feeXlm} XLM <span className="text-xs text-mute">· the actual fee is usually lower</span>
          </span>
        </div>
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
        <ErrorNote error={error} />
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => (setPreview(null), setError(null))}>
            Back
          </Button>
          <Button className="flex-1" busy={busy} onClick={() => void confirm()}>
            Sign and take back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] leading-relaxed text-mute">A site you approved can hold a permission to take tokens or NFTs from your vault later, without another signature. Disconnecting the site does not end it; taking it back here does.</p>
      {done && (
        <p className="flex flex-col items-center gap-1 rounded-xl border border-good/40 bg-good/10 px-3 py-2 text-center text-[13px] text-good">
          The permission is gone.
          <TxLink explorer={explorer} hash={done} />
        </p>
      )}
      <ErrorNote error={error} />
      {!data && !error && (
        <p className="flex items-center justify-center gap-2 py-6 text-[13px] text-mute">
          <Spinner /> Asking the network…
        </p>
      )}
      {error && !data && (
        <Button variant="secondary" onClick={load}>
          Try again
        </Button>
      )}
      {data && !data.permissions.length && <p className="rounded-xl bg-bg px-3 py-4 text-center text-[13px] text-soft">No open permission found.</p>}
      {data && data.permissions.length > 0 && (
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
          {data.permissions.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[13px] font-medium [overflow-wrap:anywhere]">{p.what}</span>
                <span className="text-[11.5px] text-mute">
                  by <span className="font-mono">{short(p.spender)}</span>
                  {p.site ? ` · for ${host(p.site)}` : ''} · {p.ends} left
                </span>
              </div>
              <button type="button" disabled={busy} className="shrink-0 text-xs font-semibold text-bad hover:underline disabled:opacity-50" onClick={() => void review(p)}>
                {busy && picked?.id === p.id ? 'Checking…' : 'Take back'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && (
        <p className="text-[11.5px] leading-relaxed text-mute">
          {data.complete ? '' : 'The network did not answer everything, so this list may be incomplete. '}
          Shown: permissions signed in this browser since STEQ 0.5.19, and any given in about the last week, which is as far back as public nodes remember.
        </p>
      )}
    </div>
  );
}
