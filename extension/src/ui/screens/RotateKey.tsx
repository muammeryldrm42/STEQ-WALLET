import { useEffect, useState } from 'react';
import { call, type RotationEnd, type RotationPreview, type RotationResult } from '../../lib/messages';
import { AddressText, Button, Card, CopyButton, ErrorNote, Field, inputClass, Modal, ShieldBadge, short, TxLink, WarnNote } from '../components';
import { ShowPhrase, VerifyPhrase } from './Onboarding';

type Step = 'password' | 'intro' | 'show' | 'verify' | 'review' | 'done';

/**
 * Moves the vault to a new ML-DSA-87 key from new words. The vault keeps its
 * address, balances, NFTs and listings: the current key signs rotate_key, and
 * from then on only the new words can move anything. The courier's XLM moves to
 * the new words' courier, since the old courier key came from the old words.
 * The wallet password comes first: without it no new words are made.
 */
export function RotateKey({ explorer, onBack, onClose, onDone }: { explorer: string; onBack: () => void; onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>('password');
  const [id, setId] = useState<string | null>(null);
  const [phrase, setPhrase] = useState('');
  const [preview, setPreview] = useState<RotationPreview | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RotationResult | null>(null);
  // Once the new words were on the screen they may be on paper too, so leaving asks first.
  const [shown, setShown] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const leave = (go: () => void) => () => (leaving ? setLeaving(null) : shown && !busy ? setLeaving(() => go) : go());

  // Tells the background worker that this window is open, and keeps the worker awake while the words are written down.
  useEffect(() => {
    if (!id) return;
    const port = chrome.runtime.connect({ name: `rotation:${id}` });
    const awake = window.setInterval(() => {
      try {
        port.postMessage('open');
      } catch {
        window.clearInterval(awake); // the worker is gone: the next step says so
      }
    }, 20_000);
    return () => {
      window.clearInterval(awake);
      port.disconnect();
    };
  }, [id]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Change vault key" onClose={step === 'done' ? onDone : leave(onClose)} onBack={step === 'password' || step === 'intro' ? leave(onBack) : undefined}>
      {leaving && (
        <div className="flex flex-col gap-4">
          <h3 className="font-display text-xl font-semibold">Stop the key change?</h3>
          <p className="text-[13.5px] leading-relaxed text-soft">
            Nothing has changed yet: your <b className="text-ink">old words</b> still control the vault, so keep that paper.
          </p>
          <WarnNote>If you stop now, the new words you saw open nothing. If you wrote them down, throw that paper away.</WarnNote>
          <Button onClick={() => setLeaving(null)}>Go on with the change</Button>
          <Button
            variant="secondary"
            onClick={() => {
              void call({ type: 'rotationDrop', id: id! }).then(leaving, leaving);
            }}
          >
            Stop, keep my old words
          </Button>
        </div>
      )}
      <div className={leaving ? 'hidden' : 'flex flex-col gap-4'}>
        {step === 'password' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                try {
                  const r = await call<{ id: string; phrase: string }>({ type: 'rotationStart', password });
                  setId(r.id);
                  setPhrase(r.phrase);
                  setStep('intro');
                } catch (err) {
                  if ((err as Error).message === 'wrong password') throw new Error('Wrong password. Check it and try again.');
                  throw err;
                } finally {
                  setPassword('');
                }
              });
            }}
          >
            <h3 className="font-display text-2xl font-semibold">Verify your password</h3>
            <Field label="Wallet password">
              <input type="password" className={inputClass} autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" busy={busy} disabled={!password}>
              Confirm
            </Button>
          </form>
        )}

        {step === 'intro' && (
          <>
            <p className="text-[13px] leading-relaxed text-soft">
              If you think someone may have seen your seed phrase, move your vault to new words. Your current key signs the change, and from then on only the new words can move anything in the vault.
            </p>
            <Card className="flex flex-col gap-1.5 p-4 text-[13px]">
              <span className="font-semibold">What stays the same</span>
              <span className="text-soft">The vault address, its balances, its NFTs and its marketplace listings. Nothing has to be moved.</span>
              <span className="mt-2 font-semibold">What changes</span>
              <span className="text-soft">The key that controls the vault (a new ML-DSA-87 key from 24 new words), and the courier: its XLM moves to a courier from the new words.</span>
            </Card>
            <WarnNote>Only the new words will control this vault. The old words stop working for it, so keep the new paper safe.</WarnNote>
            <Button onClick={() => setStep('show')}>Create new words</Button>
          </>
        )}

        {step === 'show' && (
          <ShowPhrase
            phrase={phrase}
            onBack={() => setStep('intro')}
            onNext={() => setStep('verify')}
            onReveal={() => {
              setShown(true);
              void call({ type: 'rotationShown', id: id! });
            }}
          />
        )}

        {step === 'verify' && (
          <VerifyPhrase
            phrase={phrase}
            onBack={() => setStep('show')}
            onNext={() =>
              void run(async () => {
                setPreview(await call<RotationPreview>({ type: 'rotationPreview', id: id! }));
                setStep('review');
              })
            }
          />
        )}

        {step === 'review' && preview && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                setResult(await call<RotationResult>({ type: 'rotationConfirm', id: id!, password }));
                setPassword('');
                setStep('done');
              });
            }}
          >
            <div className="flex flex-col gap-1.5 rounded-xl bg-bg p-3 text-[13px]">
              <div className="flex justify-between gap-3">
                <span className="text-mute">Vault ({preview.network})</span>
                <span className="font-mono text-soft">stays {preview.vault.slice(0, 6)}…{preview.vault.slice(-6)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-mute">Key</span>
                <span className="font-mono text-soft">
                  {preview.oldKey}… → {preview.newKey}…
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-mute">Courier</span>
                <span className="font-mono text-soft">
                  {preview.oldCourier.slice(0, 5)}…{preview.oldCourier.slice(-4)} → {preview.newCourier.slice(0, 5)}…{preview.newCourier.slice(-4)}
                </span>
              </div>
              <span className="mt-1 text-xs text-mute">Maximum network fee (paid by courier): {preview.feeXlm} XLM · usually lower</span>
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
            {busy ? (
              <p role="status" className="rounded-xl border border-line px-3 py-2.5 text-[13px] leading-relaxed text-soft">
                This can take one to two minutes: the change itself, its entry in the vault directory, then everything on the old courier. You can close this window, STEQ finishes it by itself.
              </p>
            ) : (
              <Field label="Wallet password">
                <input type="password" aria-label="Wallet password" className={inputClass} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            )}
            <ErrorNote error={error} />
            <Button type="submit" busy={busy} disabled={!password}>
              Sign with the current key and switch
            </Button>
          </form>
        )}

        {step === 'done' && result && <RotationDone result={result} explorer={explorer} onDone={onDone} />}
      </div>
    </Modal>
  );
}

/** What a finished key change means for the two papers. */
function RotationDone({ result, explorer, onDone }: { result: RotationResult; explorer: string; onDone: () => void }) {
  const money = result.money ?? [];
  const clear = !result.keep.length && !money.length && !result.unsure.length && !result.leftover;
  useEffect(() => {
    void call({ type: 'rotationSeen' });
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14px] font-semibold text-good">Done. The vault now obeys your new words.</p>
      <TxLink explorer={explorer} hash={result.hash} label="Key change transaction" />
      {result.registered ? (
        <p className="text-[12.5px] text-soft">
          The vault is recorded in the on-chain vault directory under your new key, so restoring the new words on any computer finds it again. Nothing else to write down.
        </p>
      ) : (
        <Card className="flex flex-col gap-2 p-4">
          <span className="text-[13px] font-semibold">Write this address next to your new words</span>
          <AddressText value={result.vault} />
          <CopyButton text={result.vault} label="Copy vault address" />
          <p className="text-[12px] text-mute">The vault could not be recorded in the vault directory. To restore on another computer: enter the new words, then add this address under "Already have a vault?".</p>
        </Card>
      )}
      <p className="text-[12.5px] text-soft">
        {result.movedXlm !== '0' ? `${result.movedXlm} XLM moved to your new courier.` : 'Nothing moved from the old courier.'} The old words no longer control this vault.
      </p>
      {result.keep.length > 0 && (
        <WarnNote>
          Do not throw the old words away: they still control {result.keep.join(', ')}. If someone may have seen them, change {result.keep.length === 1 ? 'that key' : 'those keys'} next, or move everything out.
          {result.keep.some((k) => /vault .*\(/.test(k)) && ' A vault named here does not open with this account any more: import the old words in the account menu to use it.'}
        </WarnNote>
      )}
      {money.length > 0 && (
        <WarnNote>The old words also hold {money.join(', ')}. Keep them until you have moved it out: import the old words in the account menu, or use another Stellar wallet.</WarnNote>
      )}
      {result.unsure.length > 0 && <WarnNote>STEQ could not check {result.unsure.join(' and ')} for other vaults of the old words. Keep them until you have looked there yourself.</WarnNote>}
      {result.leftover && (
        <WarnNote>
          Still on the old courier ({short(result.oldCourier)}), which the old words control: {result.leftover}. Restore the old words in another wallet (or as an extra account here) and move it out soon, before whoever has those words does.
        </WarnNote>
      )}
      {clear && <p className="text-[12.5px] text-good">The old courier was closed, and STEQ found nothing else on the old words.</p>}
      <Card className="flex flex-col gap-2 p-4">
        <span className="text-[13px] font-semibold">{clear ? 'Before you throw the old paper away' : 'Your courier has a new address'}</span>
        <p className="text-[12.5px] leading-relaxed text-soft">
          If an exchange or a friend has your old courier address ({short(result.oldCourier)}) saved, give them the new one first. What is still sent to the old one stays with the old words.
        </p>
        <CopyButton text={result.courier} label="Copy the new courier address" />
      </Card>
      <Button onClick={onDone}>Done</Button>
    </div>
  );
}

/** How a key change ended that was finished while its own window was closed. */
export function RotationEnded({ end, explorer, onClose }: { end: RotationEnd; explorer: string; onClose: () => void }) {
  if (end.done)
    return (
      <Modal title="Your vault key was changed" onClose={onClose}>
        <RotationDone result={end.done} explorer={explorer} onDone={onClose} />
      </Modal>
    );
  const seen = () => void call({ type: 'rotationSeen' }).then(onClose, onClose);
  if (end.unfinished)
    return (
      <Modal title="Your key change was not finished" onClose={seen}>
        <div className="flex flex-col gap-3">
          <p className="text-[13px] leading-relaxed text-soft">
            It stopped before anything was sent, because STEQ was closed or locked, or it was open for more than 15 minutes. Nothing has changed: your <b className="text-ink">old words</b> still control the vault, so keep that paper.
          </p>
          <WarnNote>The new words you saw open nothing. If you wrote them down, throw that paper away. Starting again in Settings gives you other words.</WarnNote>
          <Button onClick={seen}>OK</Button>
        </div>
      </Modal>
    );
  return (
    <Modal title="The key change did not go through" onClose={seen}>
      <div className="flex flex-col gap-3">
        <p className="text-[13px] leading-relaxed text-soft">
          The network never took it, so nothing has changed: your old words still control the vault. The new words you wrote down open nothing, so throw that paper away and start again when you like.
        </p>
        <Button onClick={seen}>OK</Button>
      </div>
    </Modal>
  );
}

/** Restore helper: point these words at a vault whose key was changed to them. */
export function AdoptVault({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <button type="button" className="self-start text-[12.5px] text-accent hover:underline" onClick={() => setOpen(true)}>
        Vault not found? Add it by address
      </button>
    );
  return (
    <Card className="flex flex-col gap-3 p-5">
      <span className="font-semibold">Add your vault by address</span>
      <p className="text-[12.5px] text-soft">STEQ checks on chain that the vault is controlled by these words before using it.</p>
      <input aria-label="Vault address" className={`${inputClass} font-mono text-[12.5px]`} placeholder="C..." spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value.trim())} />
      <ErrorNote error={error} />
      <Button
        busy={busy}
        disabled={!address}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await call({ type: 'adoptVault', address });
            onDone();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        Use this vault
      </Button>
    </Card>
  );
}
