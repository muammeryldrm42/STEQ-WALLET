import { useState } from 'react';
import { call, type RotationPreview, type RotationResult } from '../../lib/messages';
import { AddressText, Button, Card, CopyButton, ErrorNote, Field, inputClass, Modal, ShieldBadge, TxLink, WarnNote } from '../components';
import { ShowPhrase, VerifyPhrase } from './Onboarding';

type Step = 'intro' | 'show' | 'verify' | 'review' | 'done';

/**
 * Moves the vault to a new ML-DSA-87 key from new words. The vault keeps its
 * address, balances, NFTs and listings: the current key signs rotate_key, and
 * from then on only the new words can move anything. The courier's XLM moves to
 * the new words' courier, since the old courier key came from the old words.
 */
export function RotateKey({ explorer, onClose, onDone }: { explorer: string; onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>('intro');
  const [id, setId] = useState<string | null>(null);
  const [phrase, setPhrase] = useState('');
  const [preview, setPreview] = useState<RotationPreview | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RotationResult | null>(null);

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
    <Modal title="Change vault key" onClose={step === 'done' ? onDone : onClose}>
      <div className="flex flex-col gap-4">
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
            <ErrorNote error={error} />
            <Button
              busy={busy}
              onClick={() =>
                run(async () => {
                  const r = await call<{ id: string; phrase: string }>({ type: 'rotationStart' });
                  setId(r.id);
                  setPhrase(r.phrase);
                  setStep('show');
                })
              }
            >
              Create new words
            </Button>
          </>
        )}

        {step === 'show' && <ShowPhrase phrase={phrase} onBack={() => setStep('intro')} onNext={() => setStep('verify')} />}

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
                <code key={i} className="text-[12.5px] leading-relaxed break-all whitespace-pre-wrap text-soft">
                  {c}
                </code>
              ))}
            </div>
            {preview.warnings.map((w, i) => (
              <WarnNote key={i}>{w}</WarnNote>
            ))}
            <Field label="Wallet password">
              <input type="password" aria-label="Wallet password" className={inputClass} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" busy={busy} disabled={!password}>
              Sign with the current key and switch
            </Button>
          </form>
        )}

        {step === 'done' && result && (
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
            {result.leftover ? (
              <WarnNote>
                Still on the old courier ({result.oldCourier.slice(0, 5)}…{result.oldCourier.slice(-4)}), which the old words control: {result.leftover}. Restore the old words in another wallet (or as an extra account here) and move it out soon, before whoever has those words does.
              </WarnNote>
            ) : (
              <p className="text-[12.5px] text-good">The old courier was closed: nothing is left on the old words. You can throw away the old paper.</p>
            )}
            <Button onClick={onDone}>Done</Button>
          </div>
        )}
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
