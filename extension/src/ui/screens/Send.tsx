import { useEffect, useState } from 'react';
import { call, type AssetBalance, type CallError, type ErrorDetail, type LaunchData, type LaunchPool, type MarketPreview, type OtherToken, type SendPreview } from '../../lib/messages';
import { AddressText, Button, ErrorNote, Field, inputClass, Modal, short, ShieldBadge, TxLink, WarnNote } from '../components';
import { SaveContactForm, useContacts } from './AddressBook';
import { assetItem, fromUnits, lpItem, otherItem, PercentChoice, TokenPicker, toUnits, Worth } from './TokenPicker';

/** A memo that can also be sent as a number (not with a leading zero, which a number would lose). */
const canBeId = (memo: string) => /^(0|[1-9]\d{0,19})$/.test(memo) && BigInt(memo) < 2n ** 64n;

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
  const [pct, setPct] = useState<number | null>(null);
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // what the wallet can do about the error: ask for a memo, open a trustline, or point to a payment that stopped halfway
  const [detail, setDetail] = useState<ErrorDetail | null>(null);
  const [memoInput, setMemo] = useState('');
  const memo = memoInput.trim();
  const [memoType, setMemoType] = useState<'text' | 'id'>('text');
  const [noMemo, setNoMemo] = useState(false);
  // launchpad tokens the vault holds can be sent from here too, through the launchpad's own checks and review
  const [held, setHeld] = useState<LaunchPool[]>([]);
  // and tokens STEQ does not list
  const [others, setOthers] = useState<OtherToken[]>([]);
  const [lpPreview, setLpPreview] = useState<MarketPreview | null>(null);
  useEffect(() => {
    let live = true;
    call<LaunchData>({ type: 'launchpad' }).then(
      (d) => live && setHeld(d.pools.filter((p) => BigInt(p.holdingUnits || '0') > 0n)),
      () => undefined,
    );
    call<OtherToken[]>({ type: 'otherTokens' }).then(
      (t) => live && setOthers(t.filter((x) => Number(x.amount) > 0)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const items = [...assets.map(assetItem), ...held.map(lpItem), ...others.map(otherItem)];
  const item = items.find((i) => i.key === code);
  const { contacts, reload: reloadContacts } = useContacts();
  const [showBook, setShowBook] = useState(false);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const contact = contacts.find((c) => c.address === to);
  // only an ordinary payment can carry a memo, and only to a G... address; other tokens never go to an exchange
  const takesMemo = /^G[A-Z2-7]{55}$/.test(to) && !item?.pool && !item?.other;
  const asId = memoType === 'id' && canBeId(memo);

  function pickRecipient(address: string, known = contacts.find((c) => c.address === address)) {
    if (address === to) return;
    setTo(address); // a memo belongs to one address, so it goes when the address changes
    setMemo(known?.memo ?? '');
    setMemoType(known?.memoType ?? 'text');
    setNoMemo(false);
    clearError();
  }
  function fail(e: unknown) {
    setError((e as CallError).message);
    setDetail((e as CallError).detail ?? null);
  }
  function clearError() {
    setError(null);
    setDetail(null);
  }

  async function review() {
    setBusy(true);
    setError(null);
    try {
      if (item?.pool) setLpPreview(await call<MarketPreview>({ type: 'prepareLaunch', action: 'send', token: item.pool.token, to, amount }));
      else {
        const extra = item?.other ? { token: item.other.contract } : takesMemo && memo ? { memo, memoType: asId ? ('id' as const) : ('text' as const) } : takesMemo && noMemo ? { plain: true } : {};
        setPreview(await call<SendPreview>({ type: 'prepareSend', code: item?.code ?? code, to, amount, ...extra }));
      }
      setDetail(null);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  /** The courier passes a payment with a memo on, so it has to be able to hold the asset for a moment. */
  async function openLine(asset: string) {
    setBusy(true);
    setError(null);
    try {
      await call({ type: 'addTrustline', code: asset });
      setDetail(null);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      return;
    }
    await review();
  }

  async function confirm() {
    if (!preview && !lpPreview) return;
    setBusy(true);
    setError(null);
    try {
      setHash(lpPreview ? await call<string>({ type: 'confirmLaunch', id: lpPreview.id }) : await call<string>({ type: 'confirmSend', id: preview!.id }));
      onSent();
    } catch (e) {
      fail(e);
      if ((e as CallError).detail?.waiting) onSent(); // the home screen now offers to finish it or take it back
    } finally {
      setBusy(false);
    }
  }

  const sent = preview ?? (lpPreview && item ? { amount, code: item.code, to, contactName: contact?.name } : null);
  if (hash && sent) {
    return (
      <Modal title="Sent" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-good/15 text-good">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5L20 7" />
            </svg>
          </span>
          <p className="font-display text-2xl font-semibold">
            {sent.amount} {sent.code}
          </p>
          <p className="text-[13px] text-soft">
            {preview?.onward
              ? preview.onward.memo
                ? `left your vault with an ML-DSA-87 signature and was paid on with memo ${preview.onward.memo}`
                : 'left your vault with an ML-DSA-87 signature and was paid on by your courier'
              : 'signed with ML-DSA-87 and confirmed on chain'}
          </p>
          <TxLink explorer={explorer} hash={hash} />
          {!sent.contactName && !savedAs && (
            <div className="mt-2 flex w-full flex-col gap-2 rounded-xl border border-line p-3 text-left">
              <span className="text-xs text-mute">Save {short(sent.to)} to your address book?</span>
              <SaveContactForm address={sent.to} memo={preview?.onward?.memo ?? undefined} memoType={preview?.onward?.memoType ?? undefined} compact onSaved={(c) => setSavedAs(c.name)} />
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

  if (lpPreview) {
    return (
      <Modal title="Review" onClose={onClose}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 rounded-xl bg-bg p-4">
            <span className="text-xs text-mute">You send</span>
            <span className="font-display text-2xl font-semibold">
              {amount} {item?.code}
            </span>
            <span className="text-xs text-mute">STEQ launchpad token {item?.sac && short(item.sac, 6, 6)}</span>
            <span className="mt-2 text-xs text-mute">To</span>
            {contact && <span className="text-[13px] font-medium text-good">{contact.name} (saved contact)</span>}
            <AddressText value={to} />
            <span className="mt-2 text-xs text-mute">Maximum network fee (paid by courier)</span>
            <span className="text-[13px]">
              {lpPreview.feeXlm} XLM <span className="text-xs text-mute">· the actual fee is usually lower</span>
            </span>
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
            <Button className="flex-1" onClick={confirm} busy={busy}>
              Sign and send
            </Button>
          </div>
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
            {preview.onward?.memo && (
              <>
                <span className="mt-2 text-xs text-mute">Memo ({preview.onward.memoType === 'id' ? 'ID' : 'text'})</span>
                <span className="font-mono text-[13px] font-semibold [overflow-wrap:anywhere]">{preview.onward.memo}</span>
              </>
            )}
            <span className="mt-2 text-xs text-mute">Maximum network fee (paid by courier)</span>
            <span className="text-[13px]">
              {preview.feeXlm} XLM <span className="text-xs text-mute">· the actual fee is usually lower</span>
            </span>
          </div>
          {preview.onward && (
            <ol className="flex list-decimal flex-col gap-1 rounded-xl border border-line py-3 pr-3 pl-7 text-[12.5px] leading-relaxed text-soft">
              <li>Your vault pays your courier, signed with ML-DSA-87.</li>
              <li>Your courier pays it on to this address{preview.onward.memo ? ' with the memo' : ''}, as an ordinary Stellar payment signed with Ed25519.</li>
              <li className="-ml-4 list-none text-mute">The vault is a contract, so it cannot make an ordinary payment or attach a memo itself. Both steps follow each other and usually take 10 to 30 seconds.</li>
            </ol>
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
          <ErrorNote error={error} />
          {detail?.waiting ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setPreview(null)} disabled={busy}>
                Back
              </Button>
              <Button className="flex-1" onClick={confirm} busy={busy}>
                {busy && preview.onward ? 'Sending…' : 'Sign and send'}
              </Button>
            </div>
          )}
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
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-mute">Asset</span>
          <TokenPicker
            wide
            label="Token to send"
            value={code}
            items={items}
            extra={[]}
            onPick={(key) => {
              setCode(key);
              setAmount('');
              setPct(null);
            }}
          />
        </div>
        <Field
          label="Recipient (G..., C... or M... address)"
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
          <input className={`${inputClass} font-mono text-[12.5px]`} spellCheck={false} autoComplete="off" value={to} onChange={(e) => pickRecipient(e.target.value.trim())} />
        </Field>
        {showBook && !contact && (
          <ul className="-mt-2 flex max-h-44 flex-col divide-y divide-line overflow-y-auto rounded-xl border border-line" aria-label="Address book">
            {contacts.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-card2"
                  onClick={() => {
                    pickRecipient(c.address, c);
                    setShowBook(false);
                  }}
                >
                  <span className="truncate text-[13px] font-medium">{c.name}</span>
                  <span className="shrink-0 font-mono text-[11.5px] text-mute">
                    {short(c.address, 5, 5)}
                    {c.memo ? ` · memo ${short(c.memo, 6, 4)}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {takesMemo && (
          <div className="flex flex-col gap-2">
            <Field label="Memo" hint={memo ? undefined : 'Leave it empty for a normal wallet.'}>
              <input
                aria-label="Memo"
                className={`${inputClass} font-mono text-[12.5px]`}
                spellCheck={false}
                autoComplete="off"
                value={memoInput}
                onChange={(e) => {
                  setMemo(e.target.value);
                  setNoMemo(false);
                  if (detail?.memo) clearError(); // the missing memo is being typed
                }}
              />
            </Field>
            {memo && canBeId(memo) && (
              <div className="flex items-center gap-2">
                <div role="radiogroup" aria-label="Memo type" className="grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-bg p-1">
                  {(['text', 'id'] as const).map((t) => (
                    <button key={t} type="button" role="radio" aria-checked={memoType === t} onClick={() => setMemoType(t)} className={`h-7 rounded-md px-3 text-xs font-medium ${memoType === t ? 'bg-card text-ink' : 'text-mute hover:text-soft'}`}>
                      {t === 'id' ? 'ID' : 'Text'}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-mute">Most exchanges take Text. Pick ID if yours calls it a Memo ID.</span>
              </div>
            )}
            {!memo && !detail?.memo && (
              <WarnNote>
                Sending to an exchange? Don't forget the memo from its deposit page. Without it, the exchange cannot tell that the money is yours.
              </WarnNote>
            )}
          </div>
        )}
        {/^C[A-Z2-7]{55}$/.test(to) && (
          <WarnNote>
            Sending to an exchange? Not to a C... address: the money can be lost. Use the G... address and the memo from its deposit page.
          </WarnNote>
        )}
        <Field
          label="Amount"
          hint={
            item && (
              <button type="button" className="text-accent" onClick={() => (setAmount(item.amount), setPct(null))}>
                Max {item.amount} {item.code}
              </button>
            )
          }
        >
          <input className={inputClass} inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => (setAmount(e.target.value.replace(',', '.')), setPct(null))} />
          <Worth amount={amount} price={item?.price} />
        </Field>
        <div className="-mt-2">
          <PercentChoice
            units={toUnits(item?.amount ?? '0', item?.decimals)}
            active={pct}
            onPick={(p, u) => {
              setAmount(fromUnits(u, item?.decimals));
              setPct(p);
            }}
          />
        </div>
        <ErrorNote error={error} />
        {takesMemo && !memo && detail?.memo === 'likely' && (
          <label className="flex items-start gap-2 text-[12.5px] leading-relaxed text-soft">
            <input type="checkbox" className="mt-0.5 accent-[#5EEAD4]" checked={noMemo} onChange={(e) => setNoMemo(e.target.checked)} />
            I was given no memo for this address. Send it as an ordinary payment, through my courier.
          </label>
        )}
        {detail?.line && (
          <Button type="button" variant="secondary" busy={busy} onClick={() => void openLine(detail.line!)}>
            Let my courier hold {detail.line} (0.5 XLM stays reserved)
          </Button>
        )}
        <Button type="submit" busy={busy} disabled={!to || !amount}>
          Review
        </Button>
      </form>
    </Modal>
  );
}
