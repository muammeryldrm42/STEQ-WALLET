import { useState } from 'react';
import { AddressText, CopyButton, Modal, Qr, WarnNote } from '../components';

export function Receive({ vault, courier, onClose }: { vault: string; courier: string; onClose: () => void }) {
  const [tab, setTab] = useState<'vault' | 'exchange'>('vault');
  const value = tab === 'vault' ? vault : courier;
  return (
    <Modal title="Receive" onClose={onClose}>
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-bg p-1">
        {(['vault', 'exchange'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`h-9 rounded-lg text-[13px] font-medium ${tab === t ? 'bg-card2 text-ink' : 'text-mute'}`}
          >
            {t === 'vault' ? 'From a Stellar wallet' : 'From an exchange'}
          </button>
        ))}
      </div>
      <div className="flex flex-col items-center gap-3">
        <Qr value={value} />
        <AddressText value={value} />
        <CopyButton text={value} label="Copy address" />
        {tab === 'vault' ? (
          <p className="text-center text-[12.5px] leading-relaxed text-mute">
            Your vault (C... address). Funds sent here are protected by ML-DSA-87 immediately. No trustline needed. Withdrawing from an exchange?
            Use the other tab: most exchanges can only pay G... addresses.
          </p>
        ) : (
          <WarnNote>
            Most exchanges only withdraw to G... addresses. This is your courier: STEQ moves what arrives here into your vault when you press
            "Move to vault". Until then it is protected only by Ed25519. USDC needs a one-time trustline (Settings, Courier).
          </WarnNote>
        )}
      </div>
    </Modal>
  );
}
