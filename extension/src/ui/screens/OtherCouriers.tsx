import { useEffect, useState } from 'react';
import { call, type OtherCourier } from '../../lib/messages';
import { amountText, Button, Card, ErrorNote, short } from '../components';
import { plainItem, TokenAmounts } from './TokenPicker';

/**
 * Money on other couriers from the same words, so none of it is ever out of sight. An earlier courier
 * (someone paid the address from before a rotation) is emptied into the wallet. A later one (another
 * account of an imported wallet, for example) can become the courier; these stay folded away as long
 * as the current courier can pay (`low` is false).
 */
export function OtherCouriers({ courier, low, refreshKey, onChanged }: { courier: string; low: boolean; refreshKey?: number; onChanged: () => void }) {
  const [list, setList] = useState<OtherCourier[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call<OtherCourier[]>({ type: 'otherCouriers' }).then(
      (l) => live && setList(l),
      () => live && setList([]),
    );
    return () => {
      live = false;
    };
  }, [courier, refreshKey]);

  async function act(c: OtherCourier) {
    setBusy(c.index);
    setError(null);
    setNote(null);
    try {
      if (c.later) {
        await call({ type: 'useCourier', index: c.index });
        setNote(`${short(c.address)} is now your courier.`);
      } else {
        const r = await call<{ xlm: string; tokens: string[]; failed: string | null }>({ type: 'collectCourier', index: c.index });
        const parts = [Number(r.xlm) > 0 && `${amountText(r.xlm)} XLM to your courier`, r.tokens.length > 0 && `${r.tokens.join(', ')} to your vault`].filter(Boolean);
        if (parts.length) setNote(`Moved ${parts.join(' and ')}.`);
        else if (!r.failed) setNote('There was nothing left to move.');
        if (r.failed) setError(`A token could not be moved: ${r.failed}`);
      }
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const folded = low || open ? [] : list.filter((c) => c.later);
  return (
    <>
      {list.filter((c) => !folded.includes(c)).map((c) => (
        <Card key={c.address} className="flex items-center justify-between gap-3 border-accent/40 px-4 py-3">
          <span className="flex min-w-0 flex-col gap-1 text-[13px]">
            <TokenAmounts items={[...(Number(c.xlm) > 0 ? [{ code: 'XLM', amount: c.xlm }] : []), ...c.tokens].map(plainItem)} />
            <span className="text-xs text-mute">
              on {c.later ? 'another account' : 'an earlier courier'} of yours, <span className="font-mono whitespace-nowrap">{short(c.address)}</span>
            </span>
          </span>
          <Button variant={c.later ? 'secondary' : 'primary'} className="min-h-9 shrink-0 px-3 text-xs" busy={busy === c.index} disabled={busy !== null} onClick={() => void act(c)}>
            {c.later ? 'Use as courier' : 'Move it here'}
          </Button>
        </Card>
      ))}
      {folded.length > 0 && (
        <button type="button" onClick={() => setOpen(true)} className="self-start px-1 text-left text-xs text-mute hover:text-soft">
          Your words also control {folded.length === 1 ? 'another account that holds' : `${folded.length} other accounts that hold`} money. <span className="text-accent">Show</span>
        </button>
      )}
      {note && <span className="px-1 text-xs text-good">{note}</span>}
      <ErrorNote error={error} />
    </>
  );
}
