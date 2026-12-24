import { useEffect, useState } from 'react';
import { call, type AccountSummary, type NetworkName, type Overview } from '../../lib/messages';
import { AddressText, amountText, Button, Card, CopyButton, ErrorNote, inputClass, Qr, ShieldBadge, WarnNote } from '../components';
import { OtherCouriers } from './OtherCouriers';

/** Pays this account's courier from another account's courier. */
function FundFromAccount({ accountId, needs, onDone }: { accountId: string; needs: string; onDone: () => void }) {
  const [others, setOthers] = useState<AccountSummary[]>([]);
  const [fromId, setFromId] = useState('');
  // Default to what the courier still needs for its reserve and the vault deployment.
  const [amount, setAmount] = useState(String(Math.max(1, Math.ceil(Number(needs) || 5))));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<AccountSummary[]>({ type: 'listAccounts' })
      .then((list) => {
        const o = list.filter((a) => a.id !== accountId);
        setOthers(o);
        setFromId(o[0]?.id ?? '');
      })
      .catch(() => setOthers([]));
  }, [accountId]);

  if (!others.length) return null;
  return (
    <form
      className="flex flex-col gap-3 rounded-xl border border-line p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await call({ type: 'fundFromAccount', fromId, amount });
          onDone();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <span className="text-[13px] font-medium">Or pay it from another account</span>
      <div className="flex gap-2">
        <select aria-label="Pay from account" className={`${inputClass.replace('w-full', 'min-w-0 flex-1')}`} value={fromId} onChange={(e) => setFromId(e.target.value)}>
          {others.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.xlm !== null ? ` · ${amountText(a.xlm)} XLM` : ''}
            </option>
          ))}
        </select>
        <input aria-label="XLM to send" className={inputClass.replace('w-full', 'w-28 shrink-0')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} />
      </div>
      <span className="text-xs text-mute">XLM goes from that account's courier to this one. Both are Ed25519 fee accounts, so no vault signature is involved.</span>
      <ErrorNote error={error} />
      <Button type="submit" variant="secondary" busy={busy} disabled={!fromId || !(Number(amount) > 0)}>
        Send {amount || 0} XLM to this courier
      </Button>
    </form>
  );
}

/** For words a vault was changed to, while it is not in the vault directory. STEQ never takes a vault address from anyone. */
function VaultMissing({ onAgain }: { onAgain: () => void }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="self-start text-[12.5px] text-accent hover:underline" onClick={() => setOpen(true)}>
        Changed your vault key, and the vault is missing?
      </button>
    );
  return (
    <Card className="flex flex-col gap-3 p-5">
      <span className="font-semibold">Do not create a new vault yet</span>
      <p className="text-[12.5px] leading-relaxed text-soft">
        These words find a vault whose key was changed to them once it is in the vault directory. Open STEQ in the browser where you changed the key and leave it open for a few minutes: it records the vault by itself. Then look again here.
      </p>
      <p className="text-[12.5px] leading-relaxed text-soft">STEQ never asks for a vault address. If somebody sends you one, it is a trap.</p>
      <Button variant="secondary" onClick={onAgain}>
        Look again
      </Button>
    </Card>
  );
}

/** Shown until the vault exists: fund the courier, then deploy the vault. */
export function Setup({ overview, network, accountId, onChanged }: { overview: Overview; network: NetworkName; accountId?: string; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const step = overview.courierFunded ? 2 : 1;

  return (
    <div className="flex flex-col gap-4 px-4 pb-6">
      <Card className="flex flex-col gap-3 p-5">
        <span className="self-start"><ShieldBadge label="One-time setup" /></span>
        <h2 className="font-display text-xl font-semibold">Create your quantum-safe vault</h2>
        <p className="text-[13px] leading-relaxed text-soft">
          Your funds will live in a smart account that only accepts ML-DSA-87 signatures. A small courier account pays the network fees for it.
        </p>
      </Card>

      {!overview.courierFunded && <OtherCouriers courier={overview.courier} low onChanged={onChanged} />}

      <Card className={`flex flex-col gap-3 p-5 ${step === 1 ? 'border-accent/50' : ''}`}>
        <div className="flex items-center justify-between">
          <span className="font-semibold">1. Fund the courier</span>
          {overview.courierFunded && <span className="text-[12px] font-medium text-good">Done · {overview.courierXlm} XLM</span>}
        </div>
        {!overview.courierFunded && (
          <>
            <p className="text-[13px] leading-relaxed text-soft">
              {network === 'testnet'
                ? 'On testnet, friendbot funds the courier for free.'
                : `Send at least ${overview.courierNeedsXlm} XLM to the courier address from an exchange or another wallet. It covers the account reserve and the vault deployment fee.`}
            </p>
            {network === 'mainnet' && (
              <div className="flex flex-col items-center gap-3">
                <Qr value={overview.courier} />
                <AddressText value={overview.courier} />
                <CopyButton text={overview.courier} label="Copy courier address" />
              </div>
            )}
            {network === 'testnet' ? (
              <Button busy={busy === 'fund'} onClick={() => run('fund', () => call({ type: 'fundTestnet' }))}>
                Fund with friendbot
              </Button>
            ) : (
              <Button variant="secondary" busy={busy === 'check'} onClick={() => run('check', async () => undefined)}>
                I sent it, check again
              </Button>
            )}
            {accountId && <FundFromAccount accountId={accountId} needs={overview.courierNeedsXlm} onDone={onChanged} />}
          </>
        )}
      </Card>

      <Card className={`flex flex-col gap-3 p-5 ${step === 2 ? 'border-accent/50' : 'opacity-60'}`}>
        <span className="font-semibold">2. Deploy the vault</span>
        <p className="text-[13px] leading-relaxed text-soft">
          Your vault address is fixed by your seed:
        </p>
        <AddressText value={overview.vault} />
        {overview.crowdedVaultXlm !== null && (
          <WarnNote>
            Stellar's testnet is overfull right now, so its prices are far above normal: this vault can cost up to {overview.crowdedVaultXlm.toLocaleString('en-US')} XLM. It is free test money, and STEQ gets whatever is
            missing from friendbot, which can take a minute. On mainnet a vault costs about 0.5 XLM.
          </WarnNote>
        )}
        <Button disabled={step !== 2} busy={busy === 'vault'} onClick={() => run('vault', () => call({ type: 'createVault' }))}>
          Create vault
        </Button>
      </Card>
      <ErrorNote error={error} />
      <VaultMissing onAgain={onChanged} />
    </div>
  );
}
