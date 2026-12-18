import { useState } from 'react';
import { call, type AssetBalance, type SendPreview } from '../../lib/messages';
import { AddressText, Button, ErrorNote, Field, inputClass, Modal, short, ShieldBadge, TxLink, WarnNote } from '../components';
import { SaveContactForm, useContacts } from './AddressBook';

export function Send({
  assets,
  explorer,
  onClose,
  onSent,
  initialCode,
}: {
  assets: AssetBalance[];
  explorer: string;
  onClose: () => void;
  onSent: () => void;
  initialCode?: string;
}) {
  const [code, setCode] = useState(initialCode ?? assets[0]?.code ?? 'XLM');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asset = assets.find((a) => a.code === code);
  const { contacts, reload: reloadContacts } = useContacts();
  const [showBook, setShowBook] = useState(false);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const contact = contacts.find((c) => c.address === to);

  async function review() {
    setBusy(true);
    setError(null);
    try {
      setPreview(await call<SendPreview>({ type: 'prepareSend', code, to, amount }));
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
      setHash(await call<string>({ type: 'confirmSend', id: preview.id }));
      onSent();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (hash && preview) {
    return (
      <Modal title="Sent" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-good/15 text-good">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5L20 7" />
            </svg>
          </span>
          <p className="font-display text-2xl font-semibold">
            {preview.amount} {preview.code}
          </p>
          <p className="text-[13px] text-soft">signed with ML-DSA-87 and confirmed on chain</p>
          <TxLink explorer={explorer} hash={hash} />
          {!preview.contactName && !savedAs && (
            <div className="mt-2 flex w-full flex-col gap-2 rounded-xl border border-line p-3 text-left">
              <span className="text-xs text-mute">Save {short(preview.to)} to your address book?</span>
              <SaveContactForm address={preview.to} compact onSaved={(c) => setSavedAs(c.name)} />
            </div>
          )}
          {savedAs && <p className="text-[13px] text-good">Saved as "{savedAs}".</p>}
          <Button className="mt-2 w-full" onClick={onClose}>
            Done
          </Button>
        </div>
      </Modal>
    );
  }

  if (preview) {
    return (
      <Modal title="Review" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 rounded-xl bg-bg p-4">
            <span className="text-xs text-mute">You send</span>
            <span className="font-display text-2xl font-semibold">
              {preview.amount} {preview.code}
            </span>
            <span className="mt-2 text-xs text-mute">To</span>
            {preview.contactName && <span className="text-[13px] font-medium text-good">{preview.contactName} (saved contact)</span>}
            <AddressText value={preview.to} />
            <span className="mt-2 text-xs text-mute">Maximum network fee (paid by courier)</span>
            <span className="text-[13px]">
              {preview.feeXlm} XLM <span className="text-xs text-mute">· the actual fee is usually lower</span>
            </span>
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
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setPreview(null)} disabled={busy}>
              Back
            </Button>
            <Button className="flex-1" onClick={confirm} busy={busy}>
              Sign and send
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Send" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void review();
        }}
      >
        <Field label="Asset">
          <select className={inputClass} value={code} onChange={(e) => setCode(e.target.value)}>
            {assets.map((a) => (
              <option key={a.code} value={a.code}>
                {a.code} · {a.amount} available
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Recipient (G... or C... address)"
          hint={
            contact ? (
              <span className="text-good">Saved contact: {contact.name}</span>
            ) : contacts.length > 0 ? (
              <button type="button" className="text-accent" onClick={() => (setShowBook((v) => !v), void reloadContacts())}>
                {showBook ? 'Hide address book' : `Address book (${contacts.length})`}
              </button>
            ) : undefined
          }
        >
          <input className={`${inputClass} font-mono text-[12.5px]`} spellCheck={false} autoComplete="off" value={to} onChange={(e) => setTo(e.target.value.trim())} />
        </Field>
        {showBook && !contact && (
          <ul className="-mt-2 flex max-h-44 flex-col divide-y divide-line overflow-y-auto rounded-xl border border-line" aria-label="Address book">
            {contacts.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-card2"
                  onClick={() => {
                    setTo(c.address);
                    setShowBook(false);
                  }}
                >
                  <span className="truncate text-[13px] font-medium">{c.name}</span>
                  <span className="shrink-0 font-mono text-[11.5px] text-mute">{short(c.address, 5, 5)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <Field
          label="Amount"
          hint={
            asset && (
              <button type="button" className="text-accent" onClick={() => setAmount(asset.amount)}>
                Max {asset.amount} {asset.code}
              </button>
            )
          }
        >
          <input className={inputClass} inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} />
        </Field>
        <ErrorNote error={error} />
        <Button type="submit" busy={busy} disabled={!to || !amount}>
          Review
        </Button>
      </form>
    </Modal>
  );
}
