import { useState } from 'react';
import { call, type NetworkName, type Overview } from '../../lib/messages';
import { AddressText, Button, Card, CopyButton, ErrorNote, Qr, ShieldBadge } from '../components';

/** Shown until the vault exists: fund the courier, then deploy the vault. */
export function Setup({ overview, network, onChanged }: { overview: Overview; network: NetworkName; onChanged: () => void }) {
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
          Your funds will live in a smart account that only accepts ML-DSA-65 signatures. A small courier account pays the network fees for it.
        </p>
      </Card>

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
          </>
        )}
      </Card>

      <Card className={`flex flex-col gap-3 p-5 ${step === 2 ? 'border-accent/50' : 'opacity-60'}`}>
        <span className="font-semibold">2. Deploy the vault</span>
        <p className="text-[13px] leading-relaxed text-soft">
          Your vault address is fixed by your seed:
        </p>
        <AddressText value={overview.vault} />
        <Button disabled={step !== 2} busy={busy === 'vault'} onClick={() => run('vault', () => call({ type: 'createVault' }))}>
          Create vault
        </Button>
      </Card>
      <ErrorNote error={error} />
    </div>
  );
}
