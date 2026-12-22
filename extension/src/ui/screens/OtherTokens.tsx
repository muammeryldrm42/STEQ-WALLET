import { useCallback, useEffect, useState } from 'react';
import { call, type OtherToken } from '../../lib/messages';
import { AddressText, amountText, Button, CopyButton, ErrorNote, Field, inputClass, Modal, short, WarnNote } from '../components';
import { LpBadge } from './TokenPicker';

const SHOWN = 5;

/**
 * Tokens in the vault that STEQ does not list. Anyone can send any token to any vault, and a token can call
 * itself anything, so these stand apart from the listed ones: no price, no swap, and a word on what they are.
 */
export function OtherTokens({ explorer, refreshKey, onSend }: { explorer: string; refreshKey: number; onSend: (key: string) => void }) {
  const [tokens, setTokens] = useState<OtherToken[]>([]);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<OtherToken | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => call<OtherToken[]>({ type: 'otherTokens' }, { passive: true }).then(setTokens, () => undefined), []);
  useEffect(() => {
    let live = true;
    // look for ones that arrived since the last look, two days at a time (automatic, so it does not keep the wallet unlocked)
    const look = async () => {
      await load();
      for (let i = 0; i < 4 && live; i++) {
        const { upToDate } = await call<{ upToDate: boolean }>({ type: 'scanIncoming' }, { passive: true });
        await load();
        if (upToDate) return;
      }
    };
    look().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [load, refreshKey]);

  const shown = all ? tokens : tokens.slice(0, SHOWN);
  return (
    <div className="flex flex-col">
      {tokens.length > 0 && <span className="pb-1 text-xs text-mute">Not listed by STEQ</span>}
      {shown.map((t) => (
        <button
          key={t.contract}
          type="button"
          onClick={() => setOpen(t)}
          aria-label={`${t.code} details, not listed`}
          className="-mx-2 flex items-center justify-between gap-3 rounded-lg border-b border-line px-2 py-3 text-left last:border-0 hover:bg-card2/60"
        >
          <span className="flex min-w-0 items-center gap-3">
            <LpBadge pool={{ symbol: t.code }} size={36} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">{t.name}</span>
              <span className="truncate text-xs text-mute">
                {amountText(t.amount)} {t.code} · {short(t.contract)}
              </span>
            </span>
          </span>
          <span className={`shrink-0 text-xs font-medium ${t.poses ? 'text-bad' : 'text-mute'}`}>{t.poses ? `not the real ${t.poses}` : 'not listed'}</span>
        </button>
      ))}
      <div className="flex justify-between pt-2">
        <button type="button" className="text-[12.5px] font-semibold text-accent hover:underline" onClick={() => setAdding(true)}>
          Add a token
        </button>
        {tokens.length > SHOWN && (
          <button type="button" className="text-[12.5px] text-mute hover:text-ink" onClick={() => setAll((v) => !v)}>
            {all ? 'Show fewer' : `Show all ${tokens.length}`}
          </button>
        )}
      </div>

      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)}>
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <LpBadge pool={{ symbol: open.code }} size={44} />
              <span className="font-display text-2xl font-semibold [overflow-wrap:anywhere]">
                {amountText(open.amount)} {open.code}
              </span>
            </div>
            <WarnNote>
              {open.poses ? `This is not the real ${open.poses}: it only uses its name. ` : ''}STEQ does not list this token. Anyone can make one with any name and send it to you, so do not trust its name, or a link or price it
              mentions.
            </WarnNote>
            <div className="flex flex-col gap-1 text-[13px]">
              <span className="flex items-center justify-between text-xs text-mute">
                Token contract <CopyButton text={open.contract} />
              </span>
              <AddressText value={open.contract} />
              {open.issuer && (
                <>
                  <span className="mt-2 text-xs text-mute">Issuer of this classic asset</span>
                  <AddressText value={open.issuer} />
                </>
              )}
              <a href={`${explorer}/contract/${open.contract}`} target="_blank" rel="noreferrer" className="mt-2 text-[12.5px] font-semibold text-accent hover:underline">
                View on explorer
              </a>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={async () => {
                  await call({ type: 'hideToken', contract: open.contract });
                  setOpen(null);
                  void load();
                }}
              >
                Hide
              </Button>
              <Button
                className="flex-1"
                disabled={!(Number(open.amount) > 0)}
                onClick={() => {
                  setOpen(null);
                  onSend(`xt:${open.contract}`);
                }}
              >
                Send
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {adding && (
        <AddToken
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

function AddToken({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Add a token" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await call({ type: 'addToken', token });
            onAdded();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="text-[13px] leading-relaxed text-soft">
          Tokens that arrive in your vault show up by themselves, as long as STEQ is opened within about a week. For an older one, or one you are about to receive, enter it here.
        </p>
        <Field label="Token contract (C...), or a classic asset as CODE:ISSUER">
          <input className={`${inputClass} font-mono text-[12.5px]`} spellCheck={false} autoComplete="off" value={token} onChange={(e) => setToken(e.target.value.trim())} />
        </Field>
        <ErrorNote error={error} />
        <Button type="submit" busy={busy} disabled={!token}>
          Add
        </Button>
      </form>
    </Modal>
  );
}
