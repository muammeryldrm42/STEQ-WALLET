import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { call, type DappApproval, type WalletState } from '../lib/messages';
import { AddressText, Button, ErrorNote, Logo, ShieldBadge, Spinner, WarnNote, short } from './components';
import { Lock } from './screens/Lock';

const TITLES: Record<DappApproval['method'], string> = {
  connect: 'Connect this site',
  signTransaction: 'Sign a contract call',
  signAuthEntry: 'Sign an authorization',
  signMessage: 'Sign a message',
};

/** The window a website's request opens. Nothing is signed until the user presses the button. */
function Approve({ id }: { id: string }) {
  const [state, setState] = useState<WalletState | null>(null);
  const [info, setInfo] = useState<{ origin: string; method: DappApproval['method']; network: string } | null>(null);
  const [preview, setPreview] = useState<DappApproval | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function load() {
    try {
      const st = await call<WalletState>({ type: 'state' });
      setState(st);
      setInfo(await call({ type: 'dappGet', id }));
      if (st.unlocked) setPreview(await call<DappApproval>({ type: 'dappPrepare', id }));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the window opens
  }, []);

  async function decide(approve: boolean) {
    setBusy(true);
    setError(null);
    try {
      await call({ type: 'dappDecide', id, approve });
      setDone(approve ? 'Done. You can go back to the site.' : 'Rejected.');
      setTimeout(() => window.close(), 900);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (state && !state.hasWallet) return <Shell><ErrorNote error="Set up STEQ first: open it from the toolbar." /></Shell>;
  if (state && !state.unlocked) return <Lock onUnlocked={() => void load()} lockedUntil={state.lockedUntil} />;
  if (done) return <Shell><p className="py-10 text-center text-[14px] text-soft">{done}</p></Shell>;
  if (!info || (!preview && !error)) return <Shell><div className="flex justify-center py-16 text-mute"><Spinner /></div></Shell>;

  return (
    <Shell>
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-xl font-semibold">{preview?.permission ? 'Approve spending' : TITLES[info.method]}</h1>
        <p className="text-[13px] text-soft">
          <b className="break-all text-ink">{info.origin}</b> is asking, on <b className="text-ink capitalize">{info.network}</b>.
        </p>
        {preview && (
          <p className="text-xs text-mute">
            Your account: <b className="text-ink">{preview.account}</b>
            {preview.method !== 'connect' && <span className="font-mono"> · {short(preview.vault, 6, 6)}</span>}
          </p>
        )}
      </div>
      {preview && (
        <>
          {preview.method === 'connect' && (
            <div className="flex flex-col gap-2 rounded-xl bg-bg p-4 text-[13px] text-soft">
              <span>The site will see your vault address:</span>
              <AddressText value={preview.vault} />
              <span className="mt-1">It can then ask you to sign. Every request opens this window again, and you can disconnect the site in Settings.</span>
            </div>
          )}
          {preview.method === 'signMessage' && (
            <div className="flex flex-col gap-2">
              <span className="text-xs text-mute">Message (SEP-53, signed with ML-DSA-87)</span>
              <pre className="max-h-48 overflow-auto rounded-xl bg-bg p-3 text-[12.5px] whitespace-pre-wrap break-words">{preview.message}</pre>
            </div>
          )}
          {preview.leaves && preview.leaves.length > 0 && (
            <div className="flex flex-col gap-1 rounded-xl border border-line p-3">
              <span className="text-xs text-mute">Can leave your vault</span>
              {preview.leaves.map((l) => (
                <span key={l} className="text-[15px] font-semibold wrap-anywhere">
                  {l}
                </span>
              ))}
            </div>
          )}
          {(preview.method === 'signTransaction' || preview.method === 'signAuthEntry') && (
            <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-mute">Your vault authorizes exactly</span>
                <ShieldBadge />
              </div>
              {preview.calls.length ? (
                preview.calls.map((c, i) => (
                  <code key={i} className="text-[12.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-soft">
                    {c}
                  </code>
                ))
              ) : (
                <span className="text-[13px] text-soft">Nothing (no vault authorization needed).</span>
              )}
              {preview.feeXlm && <span className="text-xs text-mute">Maximum network fee, paid by your courier: {preview.feeXlm} XLM (the actual fee is usually lower)</span>}
              {preview.validForMin !== undefined && <span className="text-xs text-mute">Valid for about {preview.validForMin} minutes</span>}
            </div>
          )}
          {preview.warnings.map((w, i) => (
            <WarnNote key={i}>{w}</WarnNote>
          ))}
        </>
      )}
      <ErrorNote error={error} />
      <div className="mt-auto flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => void decide(false)} disabled={busy}>
          Reject
        </Button>
        <Button className="flex-1" onClick={() => void decide(true)} busy={busy} disabled={!preview}>
          {info.method === 'connect' ? 'Connect' : preview?.permission ? 'Approve' : 'Sign'}
        </Button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 p-5">
      <div className="flex items-center gap-2">
        <Logo size={26} />
        <span className="font-display font-semibold">STEQ</span>
      </div>
      {children}
    </main>
  );
}

const id = new URLSearchParams(location.search).get('id') ?? '';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Approve id={id} />
  </StrictMode>,
);
