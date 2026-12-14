import { useEffect, useState } from 'react';
import { call, type HistoryItem, type Overview, type WalletState } from '../../lib/messages';
import { MoveFunds, type Direction } from './MoveFunds';
import { AddressText, amountText, Button, Card, short, TxLink, usd, WarnNote } from '../components';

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
  const [move, setMove] = useState<Direction | null>(null);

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
        </div>
        <p className="text-xs text-mute">Rotate courier, USDC receiving, seed phrase and auto-lock are in Settings (gear icon).</p>
      </Card>

      <Card className="flex flex-col gap-1 p-4 text-[13px]">
        <span className="text-xs text-mute">Vault address</span>
        <AddressText value={overview.vault} />
      </Card>

      {state.network === 'mainnet' && <WarnNote>Mainnet: the STEQ contracts are unaudited. Keep amounts small.</WarnNote>}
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
