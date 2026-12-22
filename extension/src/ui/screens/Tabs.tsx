import { useEffect, useState } from 'react';
import { RotateKey } from './RotateKey';
import { call, type CourierLaunchToken, type HistoryItem, type Overview, type WalletState } from '../../lib/messages';
import { MoveFunds, type Direction } from './MoveFunds';
import { courierItem, plainItem, TokenAmounts } from './TokenPicker';
import { AddressText, amountText, Button, Card, priceText, short, TxLink, usd, WarnNote } from '../components';

const TOKEN_COLOR: Record<string, string> = {
  XLM: 'bg-ink text-bg',
  USDC: 'bg-[#2775CA] text-white',
  EURC: 'bg-[#1a4dab] text-white',
  AQUA: 'bg-[#3918ac] text-white',
  XTAR: 'bg-[#b45309] text-white',
  XRP: 'bg-[#23292f] text-white',
  USTRY: 'bg-[#0f5132] text-white',
  BLND: 'bg-[#1f2937] text-[#facc15]',
  BLNT: 'bg-[#334155] text-white',
  DAWG: 'bg-[#7c2d12] text-white',
  CARBON: 'bg-[#166534] text-white',
  LIBRE: 'bg-[#6d28d9] text-white',
  USDT0: 'bg-[#26a17b] text-white',
  PYUSD: 'bg-[#0a3d8f] text-white',
  BTC: 'bg-[#f7931a] text-white',
  ETH: 'bg-[#627eea] text-white',
  VELO: 'bg-[#111827] text-[#38bdf8]',
  yXLM: 'bg-[#3f3f46] text-white',
  yUSDC: 'bg-[#1e40af] text-white',
  SolvBTC: 'bg-[#7b61ff] text-white',
};

// Logos bundled with the extension (extension/public/tokens, sources in its NOTICE.txt): no
// request leaves the browser to draw them. Other tokens keep the lettered badge.
const TOKEN_LOGOS: Record<string, string> = Object.fromEntries(
  ['XLM', 'USDC', 'EURC', 'AQUA', 'BLND', 'PYUSD', 'SHX', 'BTC', 'ETH', 'XRP', 'USDT0', 'USDY', 'USDGLO', 'yUSDC', 'VELO', 'SolvBTC']
    .map((c) => [c, `${c}.svg`])
    .concat(['CETES', 'USTRY', 'BLNT', 'DAWG', 'XTAR', 'CARBON', 'LIBRE', 'USDx', 'yXLM', 'XRF'].map((c) => [c, `${c}.png`])),
);

export function TokenBadge({ code, size = 36 }: { code: string; size?: number }) {
  if (TOKEN_LOGOS[code]) {
    return <img src={`/tokens/${TOKEN_LOGOS[code]}`} alt="" width={size} height={size} style={{ width: size, height: size }} className="shrink-0 rounded-full" draggable={false} />;
  }
  return (
    <span
      style={{ width: size, height: size }}
      className={`flex shrink-0 items-center justify-center rounded-full font-bold ${code.length > 4 ? 'text-[8.5px]' : 'text-[10.5px]'} ${TOKEN_COLOR[code] ?? 'bg-card2 text-soft'}`}
    >
      {code}
    </span>
  );
}

export function Assets({
  overview,
  network,
  vaultOnly = true,
  onOpen,
}: {
  overview: Overview;
  network: string;
  vaultOnly?: boolean;
  onOpen?: (code: string) => void;
}) {
  // Total view: vault + courier per asset; vault view: vault only.
  const rows = vaultOnly
    ? overview.assets
    : overview.assets.map((a) => {
        const t = overview.totals?.find((x) => x.code === a.code);
        return t ? { ...a, amount: t.amount, usd: t.usd } : a;
      });
  // XLM and USDC always show; other tokens only when held. Every token can still be
  // picked in Swap and Receive.
  const held = (a: { code: string; amount: string }) => a.code === 'XLM' || a.code === 'USDC' || Number(a.amount) > 0;
  const visible = rows.filter(held);
  return (
    <div className="flex flex-col">
      {visible.map((a) => (
        <button
          type="button"
          key={a.code}
          onClick={() => onOpen?.(a.code)}
          aria-label={`${a.name} details`}
          className="-mx-2 flex items-center justify-between rounded-lg border-b border-line px-2 py-3 text-left last:border-0 hover:bg-card2/60"
        >
          <div className="flex items-center gap-3">
            <TokenBadge code={a.code} />
            <div className="flex flex-col">
              <span className="font-semibold">{a.name}</span>
              <span className="text-xs text-mute">
                {amountText(a.amount)} {a.code}
              </span>
            </div>
          </div>
          <div className="flex flex-col items-end">
            <span className="font-semibold">{a.usd !== null ? usd(a.usd) : network === 'testnet' ? 'test asset' : 'no price'}</span>
            {a.price !== null && (
              <span className="text-xs text-mute" title={a.priceSource === 'market' ? 'From the last day of trades on the Stellar network' : 'From the Reflector oracle'}>
                {a.priceSource === 'market' ? '≈ ' : ''}
                {priceText(a.price)}
              </span>
            )}
          </div>
        </button>
      ))}
      {overview.pricesFrom && <p className="pt-3 text-[11.5px] text-mute">Prices from the {overview.pricesFrom} on Stellar mainnet.</p>}
    </div>
  );
}

export function Activity({ explorer, refreshKey }: { explorer: string; refreshKey: number }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(false);
  useEffect(() => {
    let live = true;
    call<HistoryItem[]>({ type: 'history' }).then(
      (h) => live && setItems(h),
      () => live && setItems([]),
    );
    // Then look on chain for new incoming transfers and refresh the list. After a longer break the
    // wallet catches up two days at a time.
    setScanning(true);
    setScanError(false);
    (async () => {
      for (let i = 0; i < 5 && live; i++) {
        const { upToDate } = await call<{ upToDate: boolean }>({ type: 'scanIncoming' }, { passive: i > 0 });
        const h = await call<HistoryItem[]>({ type: 'history' }, { passive: true });
        if (live) setItems(h);
        if (upToDate) return;
      }
      if (live) setScanError(true);
    })()
      .catch(() => live && setScanError(true))
      .finally(() => live && setScanning(false));
    return () => {
      live = false;
    };
  }, [refreshKey]);
  if (!items) return <p className="py-6 text-center text-mute">Loading…</p>;
  return (
    <div className="flex flex-col">
      {scanning && <p className="py-2 text-center text-xs text-mute">Checking the network for incoming transfers…</p>}
      {scanError && <p className="py-2 text-center text-xs text-mute">The network did not answer everything, so the newest incoming transfers may be missing here. Your balance is still up to date.</p>}
      {!items.length && !scanning && <p className="py-6 text-center text-[13px] text-mute">No activity yet.</p>}
      <ul className="flex flex-col">
        {items.map((it) => (
          <li key={`${it.hash}-${it.kind}-${it.summary}`} className="flex items-start justify-between gap-3 border-b border-line py-3 last:border-0">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className={`truncate text-[13.5px] ${it.kind === 'receive' && !it.warning ? 'text-good' : ''}`}>
                {it.kind === 'receive' ? '+ ' : ''}
                {it.summary.replace(/M[A-Z2-7]{68}|[GC][A-Z2-7]{55}/g, (m) => short(m))}
              </span>
              <span className="text-xs text-mute">
                {new Date(it.at).toLocaleString()}
                {it.to ? ` · to your ${it.to}` : ''}
                {it.fee ? ` · fee ${it.fee} XLM` : ''}
              </span>
              {it.warning && <span className="mt-1 rounded-lg bg-bad/10 px-2 py-1 text-xs leading-snug text-bad">{it.warning}</span>}
            </div>
            <TxLink explorer={explorer} hash={it.hash} label="View" noFee />
          </li>
        ))}
      </ul>
      <p className="pt-3 text-center text-[11.5px] text-mute">
        Incoming transfers are read from the network, which remembers about a week: the list starts about a day before you first used this account here, and can miss some after a longer break. Balances are always complete.
      </p>
    </div>
  );
}

export function Security({
  state,
  overview,
  launch,
  onChanged,
}: {
  state: WalletState;
  overview: Overview;
  /** launchpad tokens on the courier */
  launch: CourierLaunchToken[];
  onChanged: () => void;
}) {
  const [move, setMove] = useState<Direction | null>(null);
  const [rotating, setRotating] = useState(false);
  const courierHolds = [...overview.courierAssets.map(plainItem), ...launch.map(courierItem)];

  return (
    <div className="flex flex-col gap-4 py-2">
      <Card className="flex flex-col gap-2 border-accent/35 bg-accent/5 p-4">
        <span className="font-semibold text-accent">Vault is quantum-safe</span>
        <p className="text-[13px] leading-relaxed text-soft">
          Funds sit in a Soroban smart account. Only an ML-DSA-87 signature from your seed can move them. The courier below cannot.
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
            <dd>{courierHolds.length ? <TokenAmounts items={courierHolds} /> : 'nothing'}</dd>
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

      <Card className="flex flex-col gap-2 p-4">
        <span className="font-semibold">Change vault key</span>
        <p className="text-[13px] leading-relaxed text-soft">
          Seed phrase exposed? Move the vault to new words without moving any funds: the vault address, balances and NFTs stay, and only the new words can move them afterwards.
        </p>
        <Button variant="secondary" onClick={() => setRotating(true)}>
          Change vault key
        </Button>
      </Card>

      {state.network === 'mainnet' && <WarnNote>Mainnet: the STEQ contracts are unaudited. Keep amounts small.</WarnNote>}
      {rotating && (
        <RotateKey
          explorer={state.explorer}
          onClose={() => setRotating(false)}
          onDone={() => {
            setRotating(false);
            onChanged();
          }}
        />
      )}
      {move && (
        <MoveFunds
          initial={move}
          launch={launch}
          vaultAssets={overview.assets}
          courier={overview.courier}
          keeps={overview.courierKeeps}
          explorer={state.explorer}
          onClose={() => setMove(null)}
          onDone={onChanged}
        />
      )}
    </div>
  );
}
