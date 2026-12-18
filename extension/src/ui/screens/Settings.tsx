import { useEffect, useRef, useState, type ReactNode } from 'react';
import { call, type NetworkName, type Overview, type WalletState } from '../../lib/messages';
import { FACTORY } from '../../lib/config';
import { AddressText, Button, CopyButton, ErrorNote, Field, inputClass, Modal, short, WarnNote } from '../components';
import { AddressBook } from './AddressBook';
import { ConnectedSites } from './ConnectedSites';

const REPO_URL = 'https://github.com/muammeryldrm42/STEQ-WALLET';
/** How long revealed recovery words stay on screen. */
const SEED_SHOW_S = 30;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line p-4">
      <h3 className="text-xs font-semibold tracking-wide text-mute uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** All wallet settings in one place, opened from the gear button in the header. */
export function Settings({
  state,
  overview,
  onClose,
  onChanged,
}: {
  state: WalletState;
  overview: Overview | null;
  onClose: () => void;
  /** Called after anything that changes wallet state (network, courier, reset). */
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [revealPw, setRevealPw] = useState('');
  const [seed, setSeed] = useState<string | null>(null);
  const [seedLeft, setSeedLeft] = useState(0);
  // Bumped whenever the words are hidden, so a reveal still in flight is thrown away.
  const revealRun = useRef(0);

  // Shown words hide by themselves: after 30 s, when the window loses focus or is
  // hidden, when the wallet locks, or when the account or network changes. Closing
  // Settings drops them too. Seeing them again needs the password again.
  useEffect(() => {
    if (!seed) return;
    const hide = () => {
      revealRun.current++;
      setSeed(null);
      setRevealPw('');
    };
    const started = Date.now();
    setSeedLeft(SEED_SHOW_S);
    const tick = window.setInterval(() => {
      const left = SEED_SHOW_S - Math.floor((Date.now() - started) / 1000);
      if (left <= 0) hide();
      else setSeedLeft(left);
    }, 500);
    const onVisibility = () => document.hidden && hide();
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session') return hide(); // locked
      const m = changes.meta;
      const was = m?.oldValue as { activeAccount?: string; network?: string } | undefined;
      const now = m?.newValue as { activeAccount?: string; network?: string } | undefined;
      if (m && (was?.activeAccount !== now?.activeAccount || was?.network !== now?.network)) hide();
    };
    // The side panel stays visible when the user switches tabs or windows, so listen for those too.
    const onTab = () => hide();
    const onWindow = (id: number) => id !== chrome.windows?.WINDOW_ID_NONE && hide();
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', onVisibility);
    chrome.storage.onChanged.addListener(onStorage);
    chrome.tabs?.onActivated?.addListener(onTab);
    chrome.windows?.onFocusChanged?.addListener(onWindow);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', onVisibility);
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.tabs?.onActivated?.removeListener(onTab);
      chrome.windows?.onFocusChanged?.removeListener(onWindow);
    };
  }, [seed]);
  const [resetPw, setResetPw] = useState('');
  const [resetWord, setResetWord] = useState('');
  const [autoLock, setAutoLock] = useState(state.autoLockMin);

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

  const version = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch {
      return '';
    }
  })();

  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {note && <p className="rounded-xl border border-good/40 bg-good/10 px-3 py-2 text-[13px] text-good">{note}</p>}
        <ErrorNote error={error} />

        <Section title="Security">
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium">
              Seed phrase {state.accountName && <span className="text-mute">({state.accountName})</span>}
            </span>
            {seed ? (
              <>
                <p className="rounded-xl bg-bg p-3 text-[13px] leading-relaxed break-words">{seed}</p>
                <p className="text-xs text-mute">Anyone with these words controls the vault and the courier. Never type them into a website.</p>
                <p className="text-xs text-mute">Hides in {seedLeft} s, or as soon as you leave this window.</p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    revealRun.current++;
                    setSeed(null);
                  }}
                >
                  Hide
                </Button>
              </>
            ) : (
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  const run = ++revealRun.current;
                  try {
                    const words = await call<string>({ type: 'revealSeed', password: revealPw });
                    if (run === revealRun.current) setSeed(words);
                  } catch (err) {
                    const m = (err as Error).message;
                    setError(m === 'wrong password' ? 'Wrong password.' : m);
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
          </div>
          <Field label="Auto-lock after (minutes)">
            <select
              className={inputClass}
              value={autoLock}
              onChange={(e) => {
                const minutes = Number(e.target.value);
                setAutoLock(minutes);
                void run('lock', async () => (await call({ type: 'setAutoLock', minutes }), `Auto-lock set to ${minutes} minutes.`));
              }}
            >
              {[5, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </Field>
        </Section>

        <Section title="Address book">
          <AddressBook />
        </Section>

        <Section title="Connected sites">
          <ConnectedSites />
        </Section>

        <Section title="Network">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1" role="radiogroup" aria-label="Network">
            {(['mainnet', 'testnet'] as NetworkName[]).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={state.network === n}
                onClick={() => state.network !== n && void run('net', async () => (await call({ type: 'setNetwork', network: n }), `Switched to ${n}.`))}
                className={`h-9 rounded-lg text-[13px] font-medium capitalize ${state.network === n ? 'bg-card text-ink' : 'text-mute hover:text-soft'}`}
              >
                {n}
              </button>
            ))}
          </div>
          {state.network === 'mainnet' && <WarnNote>Mainnet: the STEQ contracts are unaudited. Keep amounts small.</WarnNote>}
        </Section>

        {overview && (
          <Section title="Courier (fee payer)">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span className="font-mono">{short(overview.courier, 6, 6)}</span>
              <span className="flex items-center gap-2">
                <span className="text-xs text-mute">#{state.courierIndex}</span>
                <CopyButton text={overview.courier} />
              </span>
            </div>
            <p className="text-xs leading-relaxed text-mute">If the courier key leaks, only its fee balance is at risk. Rotating moves its XLM to the next courier; the vault address stays the same.</p>
            <Button
              variant="secondary"
              busy={busy === 'rotate'}
              onClick={() =>
                run('rotate', async () => {
                  const r = await call<{ courier: string; moved: string }>({ type: 'rotateCourier' });
                  return `New courier ${short(r.courier)}, moved ${r.moved} XLM to it. Update the withdrawal address saved at your exchange.`;
                })
              }
            >
              Rotate courier
            </Button>
            <Button
              variant="ghost"
              className="min-h-9 text-[13px]"
              busy={busy === 'trust'}
              onClick={() => run('trust', async () => (await call({ type: 'addTrustline' }), 'The courier can now receive USDC from exchanges.'))}
            >
              Let the courier receive USDC (0.5 XLM reserve)
            </Button>
          </Section>
        )}

        <Section title="About">
          <dl className="flex flex-col gap-2 text-[13px]">
            <div className="flex justify-between gap-4">
              <dt className="text-mute">Version</dt>
              <dd>{version}</dd>
            </div>
            {overview && (
              <div className="flex flex-col gap-1">
                <dt className="text-mute">Vault ({state.network})</dt>
                <dd>
                  <AddressText value={overview.vault} />
                </dd>
              </div>
            )}
            {(['mainnet', 'testnet'] as NetworkName[]).map((n) =>
              FACTORY[n] ? (
                <div key={n} className="flex flex-col gap-1">
                  <dt className="text-mute capitalize">Factory, {n}</dt>
                  <dd className="font-mono text-[11.5px] break-all text-soft">{FACTORY[n]}</dd>
                </div>
              ) : null,
            )}
            <div className="flex justify-between gap-4">
              <dt className="text-mute">Source code</dt>
              <dd>
                <a href={REPO_URL} target="_blank" rel="noreferrer" className="font-semibold text-accent hover:underline">
                  GitHub
                </a>
              </dd>
            </div>
          </dl>
        </Section>

        <Section title="Reset wallet">
          <p className="text-xs leading-relaxed text-mute">
            Removes every account and seed from this browser. Funds stay on chain; you can only get them back with your 24 words (and the words of any imported seed).
          </p>
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run('reset', async () => {
                await call({ type: 'resetWallet', password: resetPw });
                onClose();
                return null;
              });
            }}
          >
            <input type="password" aria-label="Password to reset the wallet" placeholder="Password" className={inputClass} value={resetPw} onChange={(e) => setResetPw(e.target.value)} />
            <input aria-label="Type RESET to confirm" placeholder="Type RESET to confirm" className={inputClass} value={resetWord} onChange={(e) => setResetWord(e.target.value)} />
            <Button type="submit" variant="secondary" busy={busy === 'reset'} disabled={!resetPw || resetWord !== 'RESET'}>
              Reset wallet
            </Button>
          </form>
        </Section>
      </div>
    </Modal>
  );
}
