import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type SeenPage } from '../lib/messages';
import { Button, ErrorNote, Spinner } from './components';

/**
 * The data of a page that reads a lot from the ledger. What it showed last is there at once (`old`), and what the
 * ledger says replaces it as soon as it has answered.
 */
export function usePage<T>(page: SeenPage, network: string) {
  const [data, setData] = useState<T | null>(null);
  const [old, setOld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const round = useRef(0); // answers to an earlier network or account are not shown any more
  const answered = useRef(false);

  /** `passive`: an automatic refresh. When it fails, what is on the page stays as it is. */
  const load = useCallback(
    (passive = false) => {
      const mine = round.current;
      return call<T>({ type: page }, { passive }).then(
        (d) => {
          if (mine !== round.current) return;
          answered.current = true;
          setData(d);
          setOld(false);
          setError(null);
        },
        (e: Error) => {
          if (mine === round.current && !passive) setError(e.message);
        },
      );
    },
    [page],
  );
  useEffect(() => {
    const mine = ++round.current;
    answered.current = false;
    setData(null);
    setOld(false);
    setError(null);
    call<T | null>({ type: 'seen', page }, { passive: true }).then(
      (d) => {
        if (!d || mine !== round.current || answered.current) return;
        setData(d);
        setOld(true);
      },
      () => undefined,
    );
    void load();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the counter as it is by then: answers still on their way belong to an earlier round
      round.current++;
    };
  }, [page, network, load]);
  return { data, old, error, load };
}

/** Says when a page still shows what it showed last, or could not be brought up to date. */
export function Freshness({ old, error, onRetry }: { old: boolean; error: string | null; onRetry: () => void }) {
  if (error)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <ErrorNote error={old ? `This is what you saw last, it could not be brought up to date: ${error}` : error} />
        <Button variant="secondary" className="min-h-9 px-3 text-xs" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  if (!old) return null;
  return (
    <p className="flex items-center gap-2 text-[12px] text-mute" role="status">
      <Spinner /> This is what you saw last. Reading the ledger…
    </p>
  );
}
