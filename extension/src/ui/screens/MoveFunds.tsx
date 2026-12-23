import { useEffect, useState } from 'react';
import { call, type AssetBalance, type CourierLaunchToken, type SendPreview, type UnlistedAsset } from '../../lib/messages';
import { amountText, Button, ErrorNote, Field, inputClass, Modal, ShieldBadge, TxLink, WarnNote } from '../components';
import { assetItem, courierItem, fromUnits, type Item, ItemBadge, PercentChoice, TokenPicker, toUnits, UnlistedNote, Worth } from './TokenPicker';

export type Direction = 'toVault' | 'toCourier';

interface Limit {
  code: string;
  held: string;
  max: string;
}

/**
 * Moves a chosen amount between the courier (G, fee payer) and the vault (C, ML-DSA-87).
 * Courier to vault is signed by the courier. Vault to courier is a normal ML-DSA-87 send
 * whose recipient is the courier, with the same "what you sign" review.
 */
export function MoveFunds({
  initial,
  launch = [],
  vaultAssets,
  courier,
  keeps,
  explorer,
  onClose,
  onDone,
}: {
  initial: Direction;
  /** launchpad tokens on the courier, keyed by contract in the list (a ticker can never stand in for a real asset) */
  launch?: CourierLaunchToken[];
  vaultAssets: AssetBalance[];
  courier: string;
  /** XLM the courier keeps after "Move everything": 4, more on an overfull testnet */
  keeps: number;
  explorer: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [dir, setDir] = useState<Direction>(initial);
  const [code, setCode] = useState('XLM');
  const [amount, setAmount] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const [limits, setLimits] = useState<Limit[] | null>(null);
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [done, setDone] = useState<{ hash: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<Limit[]>({ type: 'depositLimits' })
      .then(setLimits)
      .catch((e) => setError((e as Error).message));
  }, []);

  const picked = dir === 'toVault' ? launch.find((t) => t.token === code) : undefined;
  const label = picked?.symbol ?? code;
  const max = picked ? picked.amount : dir === 'toVault' ? limits?.find((l) => l.code === code)?.max : vaultAssets.find((a) => a.code === code)?.amount;
  // Both sides list the same tokens; the balance shown is the one of the side the funds leave.
  const items = [
    ...vaultAssets.map((a) => (dir === 'toVault' ? { ...assetItem(a), amount: limits?.find((l) => l.code === a.code)?.max ?? '0' } : assetItem(a))),
    ...(dir === 'toVault' ? launch.map(courierItem) : []),
  ];
  const item = items.find((i) => i.key === code);

  function switchDir(d: Direction) {
    setDir(d);
    if (launch.some((t) => t.token === code)) setCode('XLM');
    setAmount('');
    setPct(null);
    setError(null);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (dir === 'toVault') {
        const r = await call<{ amount: string; hash: string }>(picked ? { type: 'depositLaunch', token: picked.token, amount } : { type: 'deposit', code, amount });
        setDone({ hash: r.hash, text: `${r.amount} ${label} moved to your vault` });
        onDone();
      } else {
        setPreview(await call<SendPreview>({ type: 'prepareSend', code, to: courier, amount }));
      }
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
      const hash = await call<string>({ type: 'confirmSend', id: preview.id });
      setDone({ hash, text: `${preview.amount} ${preview.code} moved to the courier, signed with ML-DSA-87` });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Modal title="Done" onClose={onClose}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <p className="text-[14px]">{done.text}</p>
          <TxLink explorer={explorer} hash={done.hash} />
          <Button className="mt-2 w-full" onClick={onClose}>
            Close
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
            <span className="text-xs text-mute">Vault to courier</span>
            <span className="font-display text-2xl font-semibold">
              {preview.amount} {preview.code}
            </span>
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
              <code key={i} className="text-[12.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-soft">
                {c}
              </code>
            ))}
          </div>
          {preview.warnings.map((w, i) => (
            <WarnNote key={i}>{w}</WarnNote>
          ))}
          <WarnNote>Funds on the courier are protected by an Ed25519 key only. Keep there just what you need for fees.</WarnNote>
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setPreview(null)} disabled={busy}>
              Back
            </Button>
            <Button className="flex-1" onClick={confirm} busy={busy}>
              Sign and move
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Move funds" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div role="tablist" aria-label="Direction" className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1">
          {(
            [
              ['toVault', 'Courier → Vault'],
              ['toCourier', 'Vault → Courier'],
            ] as const
          ).map(([d, label]) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={dir === d}
              onClick={() => switchDir(d)}
              className={`h-9 rounded-lg text-[13px] font-medium ${dir === d ? 'bg-card text-ink' : 'text-mute hover:text-soft'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-mute">
          {dir === 'toVault'
            ? `Deposits from an exchange land on the courier. Move them into the quantum-safe vault. The courier keeps its reserve plus ${(keeps * 3) / 8} XLM for fees.`
            : 'Top up the courier so it can pay network fees, or pull funds out to the G address. Signed with your ML-DSA-87 key.'}
        </p>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-mute">Asset</span>
          <TokenPicker
            wide
            label="Token to move"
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
          label="Amount"
          hint={
            max !== undefined ? (
              <button type="button" className="text-accent" onClick={() => (setAmount(max), setPct(null))}>
                Max {amountText(max)} {label}
              </button>
            ) : (
              'Checking the courier balance...'
            )
          }
        >
          <input aria-label="Amount to move" className={inputClass} inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => (setAmount(e.target.value.replace(',', '.')), setPct(null))} />
          <Worth amount={amount} price={item?.price} />
        </Field>
        <div className="-mt-2">
          <PercentChoice
            units={toUnits(max ?? '0', item?.decimals)}
            active={pct}
            onPick={(p, u) => {
              setAmount(fromUnits(u, item?.decimals));
              setPct(p);
            }}
          />
        </div>
        {dir === 'toVault' && limits && Number(max ?? 0) === 0 && <WarnNote>Nothing to move: the courier has no {label} above what it needs for fees.</WarnNote>}
        <ErrorNote error={error} />
        <Button type="submit" busy={busy} disabled={!amount || Number(amount) <= 0}>
          {dir === 'toVault' ? 'Move to vault' : 'Review'}
        </Button>
      </form>
    </Modal>
  );
}

/**
 * One tap: everything on the courier (exchange deposits, or an older Stellar wallet
 * whose seed phrase was imported) goes into the vault. The courier keeps a little
 * XLM for fees. Each asset is one transaction (Soroban allows one call per transaction).
 */
export function SweepAll({
  waiting,
  keeps,
  unlisted,
  explorer,
  onClose,
  onDone,
}: {
  waiting: Item[];
  keeps: number;
  unlisted: UnlistedAsset[];
  explorer: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<{ code: string; amount: string; hash: string }[] | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ code: string; amount: string; hash: string }[]>({ type: 'sweep' });
      setMoved(r);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (moved) {
    return (
      <Modal title="Moved to your vault" onClose={onClose}>
        <div className="flex flex-col gap-3">
          {moved.length === 0 ? (
            <p className="text-[13px] text-soft">Nothing to move: the courier only holds what it keeps for fees.</p>
          ) : (
            moved.map((m) => (
              <div key={m.hash} className="flex items-center justify-between gap-2 rounded-xl bg-bg px-3 py-2">
                <span className="text-[13px]">
                  {amountText(m.amount)} {m.code}
                </span>
                <TxLink explorer={explorer} hash={m.hash} />
              </div>
            ))
          )}
          <p className="text-xs leading-relaxed text-mute">These funds now need your ML-DSA-87 signature to move.</p>
          <Button className="w-full" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Move everything to your vault" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5 rounded-xl bg-bg p-4">
          <span className="text-xs text-mute">On the courier now</span>
          {waiting.map((w) => (
            <span key={w.key} className="flex items-center gap-2 text-[14px]">
              <ItemBadge item={w} size={20} />
              {amountText(w.amount)} {w.code}
            </span>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-mute">
          Everything listed above moves into the quantum-safe vault. The courier keeps up to {keeps} XLM so it can pay network fees{keeps > 4 ? ', which are far above normal while testnet is overfull' : ''}. Each asset is its own transaction, signed by the
          courier.
        </p>
        <UnlistedNote assets={unlisted} />
        <ErrorNote error={error} />
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className="flex-1" onClick={run} busy={busy}>
            Move everything
          </Button>
        </div>
      </div>
    </Modal>
  );
}
