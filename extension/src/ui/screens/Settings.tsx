import { useEffect, useRef, useState, type ReactNode } from 'react';
import { hasSidePanel } from '../../lib/browser';
import { call, type AccountSummary, type NetworkName, type Overview, type WalletState } from '../../lib/messages';
import { FACTORY } from '../../lib/config';
import { AddressText, Button, CopyButton, CopySeed, ErrorNote, Field, inputClass, Modal, short, WarnNote } from '../components';
import { openWords, switchTo } from '../layout';
import { WORDS_LABEL } from './Accounts';
import { AddressBook } from './AddressBook';
import { ConnectedSites } from './ConnectedSites';
import { PasswordForm } from './Onboarding';
import { Permissions } from './Permissions';
import { RotateKey } from './RotateKey';

const REPO_URL = 'https://github.com/muammeryldrm42/STEQ-WALLET';
/** How long revealed recovery words stay available (24 words take a while to write down). */
const SEED_SHOW_S = 60;

export type SettingsPage = 'home' | 'backups' | 'autolock' | 'password' | 'vaultkey' | 'sites' | 'permissions' | 'courier' | 'contacts' | 'network' | 'about' | 'reset';

const TITLES: Record<SettingsPage, string> = {
  home: 'Settings',
  backups: 'Backups',
  autolock: 'Wallet lock',
  password: 'Change password',
  vaultkey: 'Change vault key',
  sites: 'Connected sites',
  permissions: 'Spending permissions',
  courier: 'Courier',
  contacts: 'Address book',
  network: 'Network',
  about: 'About STEQ',
  reset: 'Reset wallet',
};

// ---------- icons (simple line icons, drawn here) ----------

function Icon({ d, className = '' }: { d: string; className?: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  backups: 'M4 20h16M6 16l9.5-9.5a2.1 2.1 0 0 1 3 3L9 19H6v-3z',
  lock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  password: 'M15.5 7.5a4.5 4.5 0 1 1-4.3 5.9L9 15.6H7v2H5v2H2.5v-2.7l6.7-6.7A4.5 4.5 0 0 1 15.5 7.5zM16.5 11h.01',
  vaultkey: 'M4 12a8 8 0 0 1 13.7-5.6L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.6L4 15.5M4 20v-4.5h4.5',
  permissions: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3zM9.5 9.5l5 5M14.5 9.5l-5 5',
  sites: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  courier: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  contacts: 'M6 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8.5 15.5c.6-1.5 2-2.3 3.5-2.3s2.9.8 3.5 2.3',
  network: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  popup: 'M4 5h16v14H4zM4 9h16M13 12h4v4h-4z',
  panel: 'M4 5h16v14H4zM15 5v14',
  reset: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
  chevron: 'M9 6l6 6-6 6',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.1 6.1C3.6 7.8 2 12 2 12s3.5 7 10 7a9.8 9.8 0 0 0 4.4-1',
  alert: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16h.01',
};

function Tile({ icon, label, onClick, danger = false }: { icon: string; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-center gap-2 rounded-xl px-1 py-3 text-center hover:bg-bg ${danger ? 'text-bad' : 'text-ink'}`}
    >
      <Icon d={icon} />
      <span className="text-[12px] leading-tight font-medium">{label}</span>
    </button>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1 border-b border-line pb-3 last:border-0">
      <h3 className="pt-1 text-[15px] font-semibold">{title}</h3>
      <div className="grid grid-cols-4 gap-1">{children}</div>
    </section>
  );
}

/** Asked before the courier is rotated: what changes, what stays behind, and the wallet password, so that a stray click changes nothing. */
function ConfirmRotate({ onDone, onCancel }: { onDone: (courier: string, note: string) => void; onCancel: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rotate() {
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ courier: string; moved: string; tokens: string[]; left: string[] }>({ type: 'rotateCourier', password });
      onDone(
        r.courier,
        `New courier ${short(r.courier)}, moved ${r.moved} XLM to it${r.tokens.length ? ` and ${r.tokens.join(', ')} to your vault` : ''}.${r.left.length ? ` Could not move ${r.left.join(', ')}: still on the old courier, which your words also open in another Stellar wallet.` : ''} Update the withdrawal address saved at your exchange.`,
      );
    } catch (e) {
      const why = (e as Error).message;
      setError(why === 'wrong password' ? 'Wrong password. Check it and try again.' : why);
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border border-line bg-bg p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void rotate();
      }}
    >
      <h3 className="text-[15px] font-semibold">Rotate the courier?</h3>
      <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12.5px] leading-relaxed text-soft">
        <li>The courier gets a new address. An exchange or a friend who saved the old one needs the new one.</li>
        <li>About 1.1 XLM stays on the old courier, because Stellar keeps at least 1 XLM on every account. It still belongs to your words, and a later vault key change brings it back.</li>
        <li>Your vault, its address and your words stay the same.</li>
      </ul>
      <Field label="Wallet password">
        <input type="password" className={inputClass} autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" busy={busy} disabled={!password}>
        Rotate courier
      </Button>
      <Button type="button" variant="ghost" className="min-h-9 text-[13px]" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

/** All wallet settings, as a grid of icons like other wallets; each opens its own page. */
export function Settings({
  page,
  onPage,
  state,
  overview,
  onClose,
  onChanged,
}: {
  page: SettingsPage;
  onPage: (p: SettingsPage) => void;
  state: WalletState;
  overview: Overview | null;
  onClose: () => void;
  /** Called after anything that changes wallet state (network, courier, reset). */
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [resetPw, setResetPw] = useState('');
  const [resetWord, setResetWord] = useState('');
  const [autoLock, setAutoLock] = useState(state.autoLockMin);
  const [askRotate, setAskRotate] = useState(false);
  // Where a rotation has just led, until the overview knows it too: Copy must not give the old address meanwhile.
  const [rotated, setRotated] = useState<{ from: string; to: string } | null>(null);
  const courier = rotated && rotated.from === overview?.courier ? rotated.to : (overview?.courier ?? '');

  const go = (p: SettingsPage) => {
    setError(null);
    setNote(null);
    setAskRotate(false);
    onPage(p);
  };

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

  const messages = (
    <>
      {note && <p className="rounded-xl border border-good/40 bg-good/10 px-3 py-2 text-[13px] text-good">{note}</p>}
      <ErrorNote error={error} />
    </>
  );

  // its own window: it has its own steps, and must not lose the new words halfway
  if (page === 'vaultkey')
    return (
      <RotateKey
        explorer={state.explorer}
        onBack={() => go('home')}
        onClose={onClose}
        onDone={() => {
          onClose();
          onChanged();
        }}
      />
    );

  return (
    <Modal title={TITLES[page]} onClose={onClose} onBack={page === 'home' ? undefined : () => go('home')}>
      {page === 'home' && (
        <div className="flex flex-col gap-3">
          {messages}
          <Group title="Wallet security">
            <Tile icon={ICONS.backups} label="Backups" onClick={() => openWords('backups', () => go('backups'))} />
            <Tile icon={ICONS.lock} label="Wallet lock" onClick={() => go('autolock')} />
            <Tile icon={ICONS.password} label="Password" onClick={() => go('password')} />
            {overview?.deployed && !overview.keyChanged && <Tile icon={ICONS.vaultkey} label="Change vault key" onClick={() => openWords('vaultkey', () => go('vaultkey'))} />}
            {overview && <Tile icon={ICONS.courier} label="Courier" onClick={() => go('courier')} />}
            <Tile icon={ICONS.sites} label="Connected sites" onClick={() => go('sites')} />
            <Tile icon={ICONS.permissions} label="Spending permissions" onClick={() => go('permissions')} />
          </Group>
          <Group title="General">
            <Tile icon={ICONS.contacts} label="Address book" onClick={() => go('contacts')} />
            <Tile icon={ICONS.network} label="Network" onClick={() => go('network')} />
            {hasSidePanel &&
              (state.openAs === 'popup' ? (
                <Tile icon={ICONS.panel} label="Switch to side panel" onClick={() => void run('open-as', () => switchTo('panel'))} />
              ) : (
                <Tile icon={ICONS.popup} label="Switch to popup" onClick={() => void run('open-as', () => switchTo('popup'))} />
              ))}
          </Group>
          <Group title="Advanced">
            <Tile icon={ICONS.reset} label="Reset wallet" onClick={() => go('reset')} danger />
          </Group>
          <button type="button" onClick={() => go('about')} className="flex items-center justify-between rounded-xl border border-line px-3 py-3 text-left hover:bg-bg">
            <span className="flex items-center gap-2 text-[13.5px] font-medium">
              <Icon d={ICONS.info} className="h-5 w-5" /> About STEQ Wallet
            </span>
            <span className="flex items-center gap-1 text-[13px] text-mute">
              v{version} <Icon d={ICONS.chevron} className="h-4 w-4" />
            </span>
          </button>
        </div>
      )}

      {page === 'backups' && <Backups />}

      {page === 'autolock' && (
        <div className="flex flex-col gap-3">
          {messages}
          <Field label="Lock the wallet after this many minutes without activity">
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
          <p className="text-xs leading-relaxed text-mute">Only what you do counts as activity; the automatic balance refresh does not keep the wallet unlocked.</p>
          <Button variant="secondary" onClick={() => void run('lock-now', async () => (await call({ type: 'lock' }), null))}>
            Lock now
          </Button>
        </div>
      )}

      {page === 'password' && <ChangePassword />}

      {page === 'sites' && (
        <div className="flex flex-col gap-3">
          <ConnectedSites />
          <p className="text-xs leading-relaxed text-mute">
            Disconnecting a site does not end a spending permission you gave it.{' '}
            <button type="button" className="font-semibold text-accent hover:underline" onClick={() => go('permissions')}>
              Spending permissions
            </button>
          </p>
        </div>
      )}

      {page === 'permissions' && <Permissions explorer={state.explorer} />}

      {page === 'courier' && overview && (
        <div className="flex flex-col gap-3">
          {messages}
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="font-mono">{short(courier, 6, 6)}</span>
            <span className="flex items-center gap-2">
              <span className="text-xs text-mute">#{state.courierIndex}</span>
              <CopyButton text={courier} />
            </span>
          </div>
          <p className="text-xs leading-relaxed text-mute">The courier pays the network fees for your vault. If its key leaks, only its fee balance is at risk. Rotating moves any tokens and NFTs it holds into your vault and its XLM to the next courier; the vault address stays the same. Money that still reaches an earlier courier shows up on the home screen.</p>
          {askRotate ? (
            <ConfirmRotate
              onCancel={() => setAskRotate(false)}
              onDone={(to, text) => {
                setRotated({ from: overview.courier, to });
                setAskRotate(false);
                setNote(text);
                onChanged();
              }}
            />
          ) : (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setNote(null);
                  setError(null);
                  setAskRotate(true);
                }}
              >
                Rotate courier
              </Button>
              {overview.courierLines.includes('USDC') ? (
                <p className="text-center text-[13px] text-soft">This courier can receive USDC.</p>
              ) : (
                <Button
                  variant="ghost"
                  className="min-h-9 text-[13px]"
                  busy={busy === 'trust'}
                  onClick={() => run('trust', async () => (await call({ type: 'addTrustline' }), 'The courier can now receive USDC from exchanges.'))}
                >
                  Let the courier receive USDC (0.5 XLM reserve)
                </Button>
              )}
            </>
          )}
        </div>
      )}

      {page === 'contacts' && <AddressBook />}

      {page === 'network' && (
        <div className="flex flex-col gap-3">
          {messages}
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
        </div>
      )}

      {page === 'about' && (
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
      )}

      {page === 'reset' && (
        <div className="flex flex-col gap-3">
          {messages}
          <p className="text-xs leading-relaxed text-mute">
            Removes every account and seed from this browser. Funds stay on chain; you can only get them back with your recovery words (and the words of any imported seed).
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
        </div>
      )}
    </Modal>
  );
}

// ---------- Password ----------

function ChangePassword() {
  const [now, setNow] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(0);
  return (
    <div className="flex flex-col gap-4">
      {changed > 0 && <p className="rounded-xl border border-good/40 bg-good/10 px-3 py-2 text-[13px] text-good">Password changed. Use the new one from now on; your recovery words stay the same.</p>}
      <ErrorNote error={error} />
      <Field label="Current password">
        <input type="password" className={inputClass} autoComplete="current-password" value={now} onChange={(e) => setNow(e.target.value)} />
      </Field>
      <PasswordForm
        key={changed}
        label="New password"
        cta="Change password"
        busy={busy}
        onSubmit={async (next) => {
          setBusy(true);
          setError(null);
          try {
            await call({ type: 'changePassword', password: now, next });
            setNow('');
            setChanged((n) => n + 1);
          } catch (e) {
            const m = (e as Error).message;
            setError(m === 'wrong password' ? 'The current password is wrong.' : m);
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

// ---------- Backups: pick an account, confirm the password, then see its recovery phrase ----------

function Backups() {
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'list' | 'verify' | 'warn' | 'phrase'>('list');
  const [acct, setAcct] = useState<AccountSummary | null>(null);
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string[] | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [left, setLeft] = useState(SEED_SHOW_S);
  const [hiddenNote, setHiddenNote] = useState(false);
  // Bumped whenever the words are dropped, so a reveal still in flight is thrown away.
  const runId = useRef(0);

  useEffect(() => {
    call<AccountSummary[]>({ type: 'listAccounts' }).then(setAccounts, (e: Error) => setError(e.message));
  }, []);

  // The words go away by themselves: after SEED_SHOW_S seconds, when the panel loses
  // focus or is hidden, when the user switches tab or window, when the wallet locks or
  // the account or network changes. Seeing them again needs the password again.
  useEffect(() => {
    if (!words) return;
    const drop = () => {
      runId.current++;
      setWords(null);
      setRevealed(false);
      setPw('');
      setStep('list');
      setHiddenNote(true);
    };
    const started = Date.now();
    setLeft(SEED_SHOW_S);
    const tick = window.setInterval(() => {
      const s = SEED_SHOW_S - Math.floor((Date.now() - started) / 1000);
      if (s <= 0) drop();
      else setLeft(s);
    }, 500);
    const onVisibility = () => document.hidden && drop();
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session') {
        if ('unlocked' in changes) drop(); // locked (the session's activity time also lives here)
        return;
      }
      const m = changes.meta;
      const was = m?.oldValue as { activeAccount?: string; network?: string } | undefined;
      const now = m?.newValue as { activeAccount?: string; network?: string } | undefined;
      if (m && (was?.activeAccount !== now?.activeAccount || was?.network !== now?.network)) drop();
    };
    const onTab = () => drop();
    const onWindow = (id: number) => id !== chrome.windows?.WINDOW_ID_NONE && drop();
    window.addEventListener('blur', drop);
    document.addEventListener('visibilitychange', onVisibility);
    chrome.storage.onChanged.addListener(onStorage);
    chrome.tabs?.onActivated?.addListener(onTab);
    chrome.windows?.onFocusChanged?.addListener(onWindow);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('blur', drop);
      document.removeEventListener('visibilitychange', onVisibility);
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.tabs?.onActivated?.removeListener(onTab);
      chrome.windows?.onFocusChanged?.removeListener(onWindow);
    };
  }, [words]);

  if (step === 'list') {
    return (
      <div className="flex flex-col gap-2">
        {hiddenNote && <p className="rounded-xl bg-bg px-3 py-2 text-[12.5px] text-mute">The recovery phrase was hidden for your safety. Enter your password to see it again.</p>}
        <ErrorNote error={error} />
        <p className="text-[12.5px] text-mute">Choose an account to see the recovery phrase that backs it up.</p>
        {!accounts && !error && <p className="py-6 text-center text-mute">Loading accounts…</p>}
        <ul className="flex flex-col divide-y divide-line">
          {accounts?.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 py-3 text-left hover:text-ink"
                onClick={() => {
                  setAcct(a);
                  setPw('');
                  setError(null);
                  setHiddenNote(false);
                  setStep('verify');
                }}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2 text-[14px] font-semibold">
                    {a.name}
                    {a.words !== 'main' && <span className="rounded-full bg-bg px-2 py-0.5 text-[10.5px] font-normal text-mute">{WORDS_LABEL[a.words]}</span>}
                  </span>
                  <span className="text-[12px] text-mute">{a.xlm === null ? '—' : `${a.xlm} XLM`}</span>
                </span>
                <Icon d={ICONS.chevron} className="h-4 w-4 shrink-0 text-mute" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (step === 'verify' || step === 'warn') {
    return (
      <div className="relative flex min-h-[340px] flex-col gap-3">
        <h3 className="font-display text-2xl font-semibold">Verify your password</h3>
        <form
          className="flex flex-1 flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!acct || !pw) return;
            setBusy(true);
            setError(null);
            const run = ++runId.current;
            try {
              const phrase = await call<string>({ type: 'revealSeed', password: pw, accountId: acct.id });
              if (run !== runId.current) return;
              setWords(phrase.trim().split(/\s+/));
              setRevealed(false);
              setStep('warn');
            } catch (err) {
              const m = (err as Error).message;
              setError(m === 'wrong password' ? 'Wrong password. Check it and try again.' : m);
            } finally {
              setPw('');
              setBusy(false);
            }
          }}
        >
          <div className={`flex items-center rounded-xl border bg-bg pr-1 ${error ? 'border-bad' : 'border-line focus-within:border-accent'}`}>
            <input
              type={showPw ? 'text' : 'password'}
              aria-label="Wallet password"
              placeholder="Enter your password"
              autoComplete="current-password"
              className="min-h-11 flex-1 bg-transparent px-3 text-[14px] outline-none"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              autoFocus
            />
            <button type="button" aria-label={showPw ? 'Hide password' : 'Show password'} className="flex h-9 w-9 items-center justify-center text-mute hover:text-ink" onClick={() => setShowPw((v) => !v)}>
              <Icon d={showPw ? ICONS.eye : ICONS.eyeOff} className="h-[18px] w-[18px]" />
            </button>
          </div>
          {error && <p className="text-[12.5px] text-bad">{error}</p>}
          <p className="text-[12px] text-mute">Showing {acct?.name}'s recovery phrase.</p>
          <div className="mt-auto pt-6">
            <Button type="submit" className="w-full" busy={busy} disabled={!pw}>
              Confirm
            </Button>
          </div>
        </form>

        {step === 'warn' && (
          <div className="absolute inset-0 flex items-center justify-center bg-card/80 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-card p-5 text-center shadow-2xl">
              <Icon d={ICONS.alert} className="h-9 w-9 text-warn" />
              <p className="text-[15px] font-semibold">Protect your assets</p>
              <p className="text-[13px] leading-relaxed text-soft">
                Keep your recovery phrase safe at all times. Anyone who gets it controls your vault and courier and can take everything in them.
              </p>
              <Button className="mt-1 w-full" onClick={() => setStep('phrase')}>
                Got it
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // step === 'phrase'
  const shared = accounts?.filter((a) => a.id !== acct?.id && a.seedId && a.seedId === acct?.seedId).map((a) => a.name) ?? [];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] font-semibold text-mute">{acct?.name}</p>
      <h3 className="font-display text-xl font-semibold">Write down your recovery phrase</h3>
      <p className="text-[13px] leading-relaxed text-soft">
        Write the words down in this order and keep them somewhere safe. Never share them and never type them into a website: anyone with them can take everything.
      </p>
      <button
        type="button"
        className="relative grid grid-cols-2 gap-2 text-left"
        aria-label={revealed ? 'Hide the recovery phrase' : 'Show the recovery phrase'}
        onClick={() => setRevealed((v) => !v)}
      >
        {words?.map((w, i) => (
          <span key={i} className="flex items-center gap-2 rounded-xl border border-line bg-bg px-3 py-2.5">
            <span className="w-5 text-right text-[11px] text-mute">{i + 1}</span>
            <span className={`text-[14px] font-medium ${revealed ? '' : 'blur-[6px] select-none'}`}>{revealed ? w : 'xxxxxx'}</span>
          </span>
        ))}
        {!revealed && (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
            <Icon d={ICONS.eyeOff} className="h-8 w-8 text-ink" />
            <span className="rounded-lg bg-card/80 px-2 py-1 text-[12.5px] font-medium text-ink">
              Click to show the recovery phrase. Make sure no one can see your screen.
            </span>
          </span>
        )}
      </button>
      {revealed && words ? (
        <CopySeed phrase={words.join(' ')}>Hides in {left} s, or as soon as you leave this window.</CopySeed>
      ) : (
        <p className="text-[12px] text-mute">Hides in {left} s, or as soon as you leave this window.</p>
      )}
      {shared.length > 0 && <p className="text-[12px] text-mute">This phrase also backs up: {shared.join(', ')}.</p>}
    </div>
  );
}
