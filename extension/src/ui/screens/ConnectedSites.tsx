import { useEffect, useState } from 'react';
import { call } from '../../lib/messages';

/** Websites connected through window.steq, with a way to disconnect them. */
export function ConnectedSites() {
  const [sites, setSites] = useState<{ origin: string; connectedAt: number }[] | null>(null);
  const reload = () => call<{ origin: string; connectedAt: number }[]>({ type: 'listSites' }).then(setSites).catch(() => setSites([]));
  useEffect(() => {
    void reload();
  }, []);
  if (!sites) return null;
  if (!sites.length)
    return <p className="text-[13px] text-mute">No sites connected. Sites that support STEQ ask to connect through window.steq; each signature still needs your approval.</p>;
  return (
    <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
      {sites.map((s) => (
        <li key={s.origin} className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-[13px] font-medium">{s.origin}</span>
            <span className="text-[11.5px] text-mute">since {new Date(s.connectedAt).toLocaleDateString()}</span>
          </div>
          <button type="button" className="shrink-0 text-xs text-bad hover:underline" onClick={async () => (await call({ type: 'removeSite', origin: s.origin }), void reload())}>
            Disconnect
          </button>
        </li>
      ))}
    </ul>
  );
}
