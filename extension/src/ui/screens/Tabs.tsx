import { useEffect, useState } from 'react';
import { call, type HistoryItem, type Overview, type WalletState } from '../../lib/messages';
import { MoveFunds, type Direction } from './MoveFunds';
import { AddressText, amountText, Button, Card, ErrorNote, Field, inputClass, short, TxLink, usd, WarnNote } from '../components';

const TOKEN_COLOR: Record<string, string> = { XLM: 'bg-ink text-bg', USDC: 'bg-[#2775CA] text-white' };

export function Assets({ overview, network, vaultOnly = true }: { overview: Overview; network: string; vaultOnly?: boolean }) {
  // Total view: vault + courier per asset; vault view: vault only.
  const rows = vaultOnly
    ? overview.assets
    : overview.assets.map((a) => {
        const t = overview.totals?.find((x) => x.code === a.code);
        return t ? { ...a, amount: t.amount, usd: t.usd } : a;
      });
  return (
    <div className="flex flex-col">
      {rows.map((a) => (
        <div key={a.code} className="flex items-center justify-between border-b border-line py-3 last:border-0">
          <div className="flex items-center gap-3">
            <span className={`flex h-9 w-9 items-center justify-center rounded-full text-[10.5px] font-bold ${TOKEN_COLOR[a.code] ?? 'bg-card2'}`}>{a.code}</span>
            <div className="flex flex-col">
              <span className="font-semibold">{a.name}</span>
              <span className="text-xs text-mute">
                {amountText(a.amount)} {a.code}
              </span>
            </div>
          </div>
          <div className="flex flex-col items-end">
            <span className="font-semibold">{a.usd !== null ? usd(a.usd) : network === 'testnet' ? 'test asset' : 'no price'}</span>
            {a.price !== null && <span className="text-xs text-mute">{usd(a.price)}</span>}
          </div>
        </div>
      ))}
      {overview.pricesFrom && <p className="pt-3 text-[11.5px] text-mute">Prices from the {overview.pricesFrom} on Stellar mainnet.</p>}
    </div>
  );
}

export function Activity({ explorer, refreshKey }: { explorer: string; refreshKey: number }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  useEffect(() => {
    call<HistoryItem[]>({ type: 'history' }).then(setItems, () => setItems([]));
  }, [refreshKey]);
  if (!items) return <p className="py-6 text-center text-mute">Loading…</p>;
  if (!items.length) return <p className="py-6 text-center text-[13px] text-mute">No activity from this wallet yet. Incoming transfers show up in your balance.</p>;
  return (
    <ul className="flex flex-col">
      {items.map((it) => (
        <li key={it.hash} className="flex items-start justify-between gap-3 border-b border-line py-3 last:border-0">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[13.5px]">{it.summary.replace(/(G|C)[A-Z2-7]{55}/g, (m) => short(m))}</span>
            <span className="text-xs text-mute">{new Date(it.at).toLocaleString()}</span>
          </div>
          <TxLink explorer={explorer} hash={it.hash} label="View" />
        </li>
      ))}
    </ul>
  );
}

export function Security({
  state,
  overview,
  onChanged,
}: {
  state: WalletState;
  overview: Overview;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [revealPw, setRevealPw] = useState('');
  const [seed, setSeed] = useState<string | null>(null);
  const [move, setMove] = useState<Direction | null>(null);

  async function run(label: string, fn: () => Promise<string | null>) {
    setBusy(label);
    setError(null);
    setNote(null);
    try {
      setNote(await fn());
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }


  return (
    <div className="flex flex-col gap-4 py-2">
      <Card className="flex flex-col gap-2 border-accent/35 bg-accent/5 p-4">
        <span className="font-semibold text-accent">Vault is quantum-safe</span>
        <p className="text-[13px] leading-relaxed text-soft">
          Funds sit in a Soroban smart account. Only an ML-DSA-65 signature from your seed can move them. The courier below cannot.
        </p>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <span className="font-semibold">Courier</span>
          <span className="text-xs text-mute">#{state.courierIndex} · Ed25519</span>
        </div>
        <dl className="flex flex-col gap-1.5 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-mute">Address</dt>
            <dd className="font-mono">{short(overview.courier, 6, 6)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-mute">Holds</dt>
            <dd>{overview.courierAssets.length ? overview.courierAssets.map((a) => `${a.amount} ${a.code}`).join(', ') : 'nothing'}</dd>
          </div>
        </dl>
        <p className="text-xs leading-relaxed text-mute">If the courier key leaks, only its fee balance is at risk. Rotate it and your vault address stays the same.</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setMove('toVault')}>
            Move to vault
          </Button>
          <Button variant="secondary" onClick={() => setMove('toCourier')}>
            Move to courier
          </Button>
          <Button
            variant="secondary"
            className="col-span-2"
            busy={busy === 'rotate'}
            onClick={() =>
              run('rotate', async () => {
                const r = await call<{ courier: string; moved: string }>({ type: 'rotateCourier' });
                const funding = Number(r.moved) >= 1 ? `Moved ${r.moved} XLM to it.` : 'The old courier had too little XLM to move: send the new one 5 XLM so it can pay fees.';
                return `New courier ${short(r.courier)}. ${funding} Update the withdrawal address saved at your exchange.`;
              })
            }
          >
            Rotate courier
          </Button>
        </div>
        <Button
          variant="ghost"
          className="min-h-9 text-[13px]"
          busy={busy === 'trust'}
          onClick={() => run('trust', async () => (await call({ type: 'addTrustline' }), 'The courier can now receive USDC from exchanges.'))}
        >
          Let the courier receive USDC (0.5 XLM reserve)
        </Button>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <span className="font-semibold">Seed phrase</span>
        {seed ? (
          <>
            <p className="rounded-xl bg-bg p-3 text-[13px] leading-relaxed break-words">{seed}</p>
            <Button variant="secondary" onClick={() => setSeed(null)}>
              Hide
            </Button>
          </>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                setSeed(await call<string>({ type: 'revealSeed', password: revealPw }));
              } catch {
                setError('Wrong password.');
              } finally {
                setRevealPw('');
              }
            }}
          >
            <input type="password" aria-label="Password to reveal the seed" placeholder="Password" className={inputClass} value={revealPw} onChange={(e) => setRevealPw(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!revealPw}>
              Reveal
            </Button>
          </form>
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <Field label="Auto-lock after (minutes)">
          <select
            className={inputClass}
            value={state.autoLockMin}
            onChange={(e) => run('lock', async () => (await call({ type: 'setAutoLock', minutes: Number(e.target.value) }), null))}
          >
            {[5, 15, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex flex-col gap-1 text-[13px]">
          <span className="text-xs text-mute">Vault address</span>
          <AddressText value={overview.vault} />
        </div>
      </Card>

      {state.network === 'mainnet' && <WarnNote>Mainnet: the STEQ contracts are unaudited. Keep amounts small.</WarnNote>}
      {note && <p className="rounded-xl border border-good/40 bg-good/10 px-3 py-2 text-[13px] text-good">{note}</p>}
      <ErrorNote error={error} />
      {move && (
        <MoveFunds
          initial={move}
          vaultAssets={overview.assets}
          courier={overview.courier}
          explorer={state.explorer}
          onClose={() => setMove(null)}
          onDone={onChanged}
        />
      )}
    </div>
  );
}
