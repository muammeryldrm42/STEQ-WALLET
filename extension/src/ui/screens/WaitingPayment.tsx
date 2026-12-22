import { useEffect, useState } from 'react';
import { call, type WaitingPayment as Waiting } from '../../lib/messages';
import { Button, ErrorNote, short } from '../components';

/** A payment with a memo whose second step did not go through: the money left the vault and is on the courier. */
export function WaitingPayment({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [busy, setBusy] = useState<'finish' | 'back' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = () => call<Waiting | null>({ type: 'waitingPayment' }, { passive: true }).then(setWaiting, () => undefined);
  useEffect(() => {
    void load();
  }, [refreshKey]);

  async function run(what: 'finish' | 'back') {
    setBusy(what);
    setError(null);
    try {
      if (what === 'finish') {
        await call({ type: 'finishPayment' });
        setNote(`${waiting!.amount} ${waiting!.code} sent to ${short(waiting!.to)}.`);
      } else {
        const r = await call<{ amount: string; code: string }>({ type: 'takeBackPayment' });
        // the courier always keeps what it needs to pay fees, so a small amount of XLM can stay there
        setNote(Number(r.amount) ? `${r.amount} ${r.code} is back in your vault.` : r.code === 'XLM' ? 'The XLM stays on your courier, which needs it for fees.' : `Your courier does not hold any ${r.code} any more.`);
      }
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      void load();
    }
  }

  if (!waiting) return note ? <p className="rounded-xl border border-good/40 bg-good/10 px-4 py-3 text-[13px] text-good">{note}</p> : null;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3">
      <span className="text-[13px] leading-relaxed text-warn">
        {waiting.amount} {waiting.code} for {short(waiting.to, 6, 6)}
        {waiting.memo ? ` (memo ${waiting.memo})` : ''} left your vault but did not arrive yet. It is on your courier.
      </span>
      <div className="flex gap-1.5">
        <Button className="min-h-9 px-3 text-xs" busy={busy === 'finish'} disabled={busy !== null} onClick={() => void run('finish')}>
          Finish the payment
        </Button>
        <Button variant="secondary" className="min-h-9 px-3 text-xs" busy={busy === 'back'} disabled={busy !== null} onClick={() => void run('back')}>
          Take it back
        </Button>
      </div>
      <ErrorNote error={error} />
    </div>
  );
}
