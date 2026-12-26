import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type CourierLaunchToken, type NetworkName, type Overview, type RotationEnd, type UnlistedAsset, type WalletState } from '../../lib/messages';
import { amountText, Button, Logo, Card, CopyButton, ErrorNote, ShieldBadge, short, Spinner, usd, WarnNote, Wordmark } from '../components';
import { openFullPage } from '../layout';
import { Setup } from './Setup';
import { Send } from './Send';
import { Receive } from './Receive';
import { Swap } from './Swap';
import { MoveFunds, SweepAll } from './MoveFunds';
import { courierItem, plainItem, TokenAmounts, UnlistedNote } from './TokenPicker';
import { AccountButton, Accounts } from './Accounts';
import { Settings, type SettingsPage } from './Settings';
import { Activity, Assets, Security } from './Tabs';
import { TokenDetail } from './TokenDetail';
import { Nfts } from './Nfts';
import { Market, MarketTeaser } from './Market';
import { LaunchHoldings, Launchpad, LaunchTeaser } from './Launchpad';
import { Defi, DefiHoldings, DefiTeaser } from './Defi';
import { OtherCouriers } from './OtherCouriers';
import { RotationEnded } from './RotateKey';
import { OtherTokens } from './OtherTokens';
import { WaitingPayment } from './WaitingPayment';

type Tab = 'assets' | 'nfts' | 'activity' | 'security';
type Page = 'wallet' | 'market' | 'launchpad' | 'defi';

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="flex h-9 w-9 items-center justify-center rounded-lg border border-line2 bg-card text-soft hover:text-ink">
      {children}
    </button>
  );
}

function Header({
  state,
  wide,
  onNetwork,
  onLock,
  onAccounts,
  onSettings,
}: {
  state: WalletState;
  wide: boolean;
  onNetwork: (n: NetworkName) => void;
  onLock: () => void;
  onAccounts: () => void;
  onSettings: () => void;
}) {
  return (
    <header className={`flex flex-wrap items-center justify-between ${wide ? 'gap-3' : 'gap-2'} ${wide ? 'border-b border-line px-8 py-4' : 'px-4 pt-4 pb-3'}`}>
      <div className="flex items-center gap-3">
        {wide ? <Wordmark /> : <Logo />}
        {wide && <span className="text-[13px] text-mute">Quantum-safe Stellar wallet</span>}
        <AccountButton name={state.accountName} onClick={onAccounts} />
      </div>
      <div className="flex items-center gap-1.5">
        <label className="relative">
          <span className="sr-only">Network</span>
          <span className={`pointer-events-none absolute top-1/2 left-2.5 h-[7px] w-[7px] -translate-y-1/2 rounded-full ${state.network === 'mainnet' ? 'bg-good' : 'bg-warn'}`} />
          <select
            value={state.network}
            onChange={(e) => onNetwork(e.target.value as NetworkName)}
            className="h-9 appearance-none rounded-full border border-line2 bg-card pr-3 pl-6 text-xs text-soft"
          >
            <option value="testnet">Testnet</option>
            <option value="mainnet">Mainnet</option>
          </select>
        </label>
        {!wide && (
          <IconButton label="Open full page" onClick={() => void openFullPage()}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M14 4h6v6M20 4l-8 8M10 4H4v16h16v-6" />
            </svg>
          </IconButton>
        )}
        <IconButton label="Settings" onClick={onSettings}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </IconButton>
        <IconButton label="Lock" onClick={onLock}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
        </IconButton>
      </div>
    </header>
  );
}

function ActionButton({ label, onClick, disabled, children }: { label: string; onClick?: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-16 flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-card text-xs text-ink hover:border-line2"
    >
      {children}
      {label}
    </button>
  );
}

function CourierRescue({ courier, network, onFixed }: { courier: string; network: NetworkName; onFixed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function fund() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await call({ type: 'fundTestnet' });
      setNote('Courier funded with testnet XLM.');
      onFixed();
    } catch (e) {
      const msg = (e as Error).message;
      setError(/fund|exist|400/i.test(msg) ? 'Friendbot refused (it only funds a brand new account). Send XLM to the courier instead.' : msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3">
      <span className="text-[13px] text-warn">
        The courier is low on XLM and cannot pay fees. Send 3 or more XLM to {short(courier, 6, 6)} (Receive, "From an exchange").
      </span>
      {network === 'testnet' && (
        <Button className="min-h-9 self-start px-3 text-xs" busy={busy} onClick={() => void fund()}>
          Fund with friendbot
        </Button>
      )}
      {note && <span className="text-xs text-good">{note}</span>}
      <ErrorNote error={error} />
    </div>
  );
}

export function Home({ state, wide, onStateChange }: { state: WalletState; wide: boolean; onStateChange: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('assets');
  const [modal, setModal] = useState<'send' | 'receive' | 'swap' | 'move' | 'sweep' | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [preset, setPreset] = useState<string | undefined>(undefined);
  const [refreshKey, setRefreshKey] = useState(0);
  const [keyChange, setKeyChange] = useState<RotationEnd | null>(null);
  const [accounts, setAccounts] = useState<'list' | 'import' | null>(null);
  const [settings, setSettings] = useState<SettingsPage | null>(null);
  const pageOf = (h: string): Page => (h === '#market' ? 'market' : h === '#launchpad' ? 'launchpad' : h === '#defi' ? 'defi' : 'wallet');
  const [page, setPageState] = useState<Page>(() => (wide ? pageOf(location.hash) : 'wallet'));
  const setPage = (p: Page) => {
    setPageState(p);
    history.replaceState(null, '', p === 'wallet' ? location.pathname : `#${p}`);
  };
  const now = useRef({ page, settings });
  now.current = { page, settings };
  useEffect(() => {
    if (!wide) return;
    const onHash = () => {
      const words = /^#(backups|vaultkey|import)$/.exec(location.hash)?.[1];
      if (!words) return setPageState(pageOf(location.hash));
      // asked for in the popup: it opens on top of the tab that is shown, whose address comes back
      setPage(now.current.page);
      if (now.current.settings === 'vaultkey') return; // new words may be on the screen: they stay there
      setSettings(words === 'import' ? null : (words as SettingsPage));
      setAccounts(words === 'import' ? 'import' : null);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [wide]);
  const [vaultOnly, setVaultOnlyState] = useState(() => {
    try {
      return localStorage.getItem('steq.vaultOnly') === '1';
    } catch {
      return false;
    }
  });
  const setVaultOnly = (v: boolean) => {
    setVaultOnlyState(v);
    try {
      localStorage.setItem('steq.vaultOnly', v ? '1' : '0');
    } catch {
      /* storage unavailable: keep it for this page only */
    }
  };

  const load = useCallback(async (passive = false) => {
    try {
      const next = await call<Overview>({ type: 'overview' }, { passive });
      setOverview(next);
      // stays until it is closed; the window of a running key change, in Settings, says it itself
      if (next.rotated && !now.current.settings) setKeyChange(next.rotated);
      setError(null);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg === 'wallet is locked') onStateChange();
      else setError(msg);
    }
  }, [onStateChange]);

  useEffect(() => {
    void load();
  }, [load, state.network, state.accountId, refreshKey]);
  const changingKey = overview?.changingKey ?? false;
  useEffect(() => {
    // automatic refresh: passive, so it does not count as activity for auto-lock
    const t = setInterval(() => document.visibilityState === 'visible' && void load(true), changingKey ? 8_000 : 20_000);
    return () => clearInterval(t);
  }, [load, state.network, state.accountId, refreshKey, changingKey]);

  // launchpad tokens someone sent to the courier: shown with the other deposits, so they can be moved to the vault
  const [courierLaunch, setCourierLaunch] = useState<CourierLaunchToken[]>([]);
  // other classic assets on the courier (an imported wallet can hold any): named, so nothing seems to vanish
  const [unlisted, setUnlisted] = useState<UnlistedAsset[]>([]);
  useEffect(() => {
    let live = true;
    call<CourierLaunchToken[]>({ type: 'courierLaunchTokens' }).then(
      (t) => live && setCourierLaunch(t),
      () => live && setCourierLaunch([]),
    );
    call<UnlistedAsset[]>({ type: 'courierUnlisted' }).then(
      (a) => live && setUnlisted(a),
      () => live && setUnlisted([]),
    );
    return () => {
      live = false;
    };
  }, [state.network, state.accountId, state.courierIndex, refreshKey]);

  const refresh = () => setRefreshKey((k) => k + 1);

  const header = (
    <Header
      state={state}
      wide={wide}
      onNetwork={async (n) => {
        await call({ type: 'setNetwork', network: n });
        onStateChange();
      }}
      onLock={async () => {
        await call({ type: 'lock' });
        onStateChange();
      }}
      onAccounts={() => setAccounts('list')}
      onSettings={() => setSettings('home')}
    />
  );
  // With their keys both dialogs live on when the screen under them changes, for example once the balances arrive.
  const settingsModal = settings && (
    <Settings
      key="settings"
      page={settings}
      onPage={setSettings}
      state={state}
      overview={overview}
      onClose={() => {
        setSettings(null);
        void load(); // a key change may be running
      }}
      onChanged={() => {
        onStateChange();
        refresh();
      }}
    />
  );
  const accountsModal = accounts && (
    <Accounts
      key={`accounts-${accounts}`}
      start={accounts}
      onClose={() => setAccounts(null)}
      onChanged={() => {
        setOverview(null);
        onStateChange();
        refresh();
      }}
    />
  );

  const pageNav = (
    <div className="mx-auto flex max-w-[1200px] gap-6 px-8 pt-5" role="tablist">
      {(
        [
          ['wallet', 'Wallet'],
          ['market', 'NFT Marketplace'],
          ['launchpad', 'Launchpad'],
          ['defi', 'DeFi'],
        ] as const
      ).map(([k, label]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={page === k}
          onClick={() => setPage(k)}
          className={`-mb-px border-b-2 pb-2 text-[15px] ${page === k ? 'border-accent font-semibold text-ink' : 'border-transparent text-mute hover:text-ink'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  // The other tabs read the ledger themselves. They wait for the home screen's balances only while it is not known
  // whether this vault exists.
  if (wide && page !== 'wallet' && (overview ? overview.deployed : state.vaultSeen)) {
    return (
      <div className="min-h-screen">
        {header}
        {pageNav}
        <main className="mx-auto max-w-[1200px] px-8 py-7">
          {page === 'launchpad' && <Launchpad key={state.accountId} explorer={state.explorer} network={state.network} />}
          {page === 'market' && <Market key={state.accountId} explorer={state.explorer} network={state.network} />}
          {page === 'defi' && (
            <Defi
              key={state.accountId}
              explorer={state.explorer}
              network={state.network}
              onSwap={(code) => {
                setPage('wallet');
                setPreset(code);
                setModal('swap');
              }}
            />
          )}
        </main>
        {accountsModal}
        {settingsModal}
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="min-h-screen">
        {header}
        {accountsModal}
{settingsModal}
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center text-mute">
          {error ? (
            <>
              <ErrorNote error={error} />
              <Button variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            </>
          ) : (
            <>
              <Spinner />
              <span>Reading the ledger…</span>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!overview.deployed) {
    return (
      <div className="min-h-screen">
        {header}
        {accountsModal}
{settingsModal}
        <div className={wide ? 'mx-auto max-w-xl pt-6' : ''}>
          <Setup overview={overview} network={state.network} accountId={state.accountId} onChanged={refresh} />
        </div>
      </div>
    );
  }

  const courierXlm = Number(overview.courierXlm ?? 0);
  // The courier keeps about 4 XLM for fees (more on an overfull testnet); only flag XLM well above that (a deposit or an imported wallet).
  const deposits = overview.keyChanged || overview.changingKey ? [] : [...overview.courierAssets.filter((a) => a.code !== 'XLM' || Number(a.amount) > overview.courierKeeps * 1.5).map(plainItem), ...courierLaunch.map(courierItem)];

  const vaultXlm = overview.assets.find((a) => a.code === 'XLM')?.amount ?? '0';
  const totalXlm = overview.totals?.find((a) => a.code === 'XLM')?.amount ?? vaultXlm;
  const headline = vaultOnly
    ? overview.totalUsd !== null
      ? usd(overview.totalUsd)
      : `${amountText(vaultXlm)} XLM`
    : overview.totalUsdAll !== null && overview.totalUsdAll !== undefined
      ? usd(overview.totalUsdAll)
      : `${amountText(totalXlm)} XLM`;

  const balanceCard = (
    <Card className={`flex flex-col gap-3.5 ${wide ? 'p-6' : 'p-5'}`}>
      <div className="flex items-start justify-between gap-2">
        {vaultOnly ? (
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-mute">Vault</span>
            <span className="flex items-center gap-2 font-mono text-[13px]">
              {short(overview.vault)}
              <CopyButton text={overview.vault} />
            </span>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            <span className="text-xs text-mute">Total balance</span>
            <span className="text-[13px] text-soft">Vault + courier</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          {vaultOnly && <ShieldBadge />}
          <button
            type="button"
            aria-pressed={vaultOnly}
            onClick={() => setVaultOnly(!vaultOnly)}
            title={vaultOnly ? 'Show vault + courier' : 'Show the vault only'}
            className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${vaultOnly ? 'border-accent bg-accent/15 text-accent' : 'border-line2 bg-bg text-soft hover:text-ink'}`}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" />
            </svg>
            Vault
          </button>
        </div>
      </div>
      <span className={`font-display font-semibold tracking-tight ${wide ? 'text-5xl' : 'text-4xl'}`}>{headline}</span>
      <span className="text-xs text-mute">
        {vaultOnly
          ? 'Every spend from this vault needs a post-quantum ML-DSA-87 signature.'
          : `Vault ${amountText(vaultXlm)} XLM · Courier ${amountText(overview.courierXlm ?? '0')} XLM. Only the vault is quantum-safe.`}
      </span>
    </Card>
  );

  const actions = (
    <div className="grid grid-cols-4 gap-2">
      <ActionButton label="Send" onClick={() => setModal('send')} disabled={courierXlm < 1.1 || overview.keyChanged || overview.changingKey}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
      </ActionButton>
      <ActionButton label="Receive" onClick={() => setModal('receive')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 5v14M5 12l7 7 7-7" />
        </svg>
      </ActionButton>
      <ActionButton label="Swap" onClick={() => setModal('swap')} disabled={courierXlm < 1.1 || overview.keyChanged || overview.changingKey}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />
        </svg>
      </ActionButton>
      <ActionButton label="History" onClick={() => setTab('activity')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      </ActionButton>
    </div>
  );

  const courierStrip = (
    <Card className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-xs text-mute">Courier (fee payer)</span>
        <span className="font-mono text-[12.5px]">
          {short(overview.courier)} · {amountText(overview.courierXlm ?? '0')} XLM
        </span>
      </div>
      {overview.changingKey ? (
        <span className="text-xs font-medium whitespace-nowrap text-mute">Changing</span>
      ) : courierXlm >= 1.5 ? (
        <span className="text-xs font-medium whitespace-nowrap text-good">Fees covered</span>
      ) : (
        <span className="text-xs font-medium whitespace-nowrap text-warn">Needs XLM</span>
      )}
    </Card>
  );

  const banners = (
    <>
      {overview.changingKey && (
        <WarnNote>A change of your vault key is on its way. STEQ finishes it by itself, which can take one to two minutes. Keep both papers until then.</WarnNote>
      )}
      {overview.onItsWay.map((what) => (
        <WarnNote key={what}>
          {what.replace(/M[A-Z2-7]{68}|[GC][A-Z2-7]{55}/g, (m) => short(m))}: not decided yet, the network is taking its time. Do not send it again. STEQ writes it into your history as soon as it knows.
        </WarnNote>
      ))}
      {overview.keyChanged && !overview.changingKey && (
        <WarnNote>
          This vault answers to other words now: its key was changed. To spend from it, restore STEQ with the new words. If you did not change the key yourself, someone else had your words: do not send
          anything more to this vault.
        </WarnNote>
      )}
      {overview.replacedVault && (
        <WarnNote>
          These words are out of date: the vault {short(overview.replacedVault)} answers to newer ones now. To open it, restore STEQ with the newest words. If someone may have seen these, keep nothing in the vault
          shown here.
        </WarnNote>
      )}
      {overview.unrecorded && (
        <WarnNote>
          Your words alone do not find this vault yet, because it is not in the vault directory. STEQ records it by itself while it is open and the courier has XLM. Keep STEQ in this browser until this note is gone.
        </WarnNote>
      )}
      {courierXlm < 1.5 && !overview.changingKey && (
        <CourierRescue
          courier={overview.courier}
          network={state.network}
          onFixed={() => {
            refresh();
            onStateChange();
          }}
        />
      )}
      <WaitingPayment key={overview.courier} refreshKey={refreshKey} onChanged={refresh} />
      {!overview.changingKey && (
        <OtherCouriers
          courier={overview.courier}
          low={courierXlm < 1.5}
          refreshKey={refreshKey}
          onChanged={() => {
            refresh();
            onStateChange();
          }}
        />
      )}
      {deposits.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-accent/40 px-4 py-3">
          <span className="flex flex-col gap-1 text-[13px]">
            <TokenAmounts items={deposits} />
            <span className="text-xs text-mute">waiting on the courier</span>
          </span>
          <div className="flex shrink-0 gap-1.5">
            <Button variant="secondary" className="min-h-9 px-3 text-xs" onClick={() => setModal('move')}>
              Choose
            </Button>
            <Button className="min-h-9 px-3 text-xs" onClick={() => setModal('sweep')}>
              Move everything
            </Button>
          </div>
        </Card>
      )}
      <UnlistedNote assets={unlisted} />
    </>
  );

  const tabs = (
    <div className="flex flex-col">
      <div className="flex gap-5 border-b border-line" role="tablist">
        {(['assets', 'nfts', 'activity', 'security'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 pb-2.5 text-sm capitalize ${tab === t ? 'border-accent font-semibold text-ink' : 'border-transparent text-mute'}`}
          >
            {t === 'nfts' ? 'NFTs' : t}
          </button>
        ))}
      </div>
      <div className="pt-2">
        {tab === 'assets' && (
          <div className="flex flex-col gap-4">
            <Assets overview={overview} network={state.network} vaultOnly={vaultOnly} onOpen={setDetail} />
            <OtherTokens
              explorer={state.explorer}
              refreshKey={refreshKey}
              onSend={(key) => {
                setPreset(key);
                setModal('send');
              }}
            />
            <LaunchHoldings network={state.network} refreshKey={refreshKey} onOpen={() => (wide ? setPage('launchpad') : void openFullPage('#launchpad'))} />
            <DefiHoldings key={state.accountId} refreshKey={refreshKey} onOpen={() => (wide ? setPage('defi') : void openFullPage('#defi'))} />
            <div className="grid grid-cols-2 gap-3">
              <LaunchTeaser onOpenFull={() => (wide ? setPage('launchpad') : void openFullPage('#launchpad'))} />
              <DefiTeaser onOpenFull={() => (wide ? setPage('defi') : void openFullPage('#defi'))} />
            </div>
          </div>
        )}
        {tab === 'nfts' && (
          <div className="flex flex-col gap-4">
            <MarketTeaser onOpenFull={() => (wide ? setPage('market') : void openFullPage('#market'))} />
            <Nfts explorer={state.explorer} network={state.network} />
          </div>
        )}
        {tab === 'activity' && <Activity explorer={state.explorer} refreshKey={refreshKey} />}
        {tab === 'security' && (
          <Security
            state={state}
            overview={overview}
            launch={courierLaunch}
            onChanged={() => {
              refresh();
              onStateChange();
            }}
          />
        )}
      </div>
    </div>
  );

  const modals = (
    <>
      {detail &&
        (() => {
          const a = overview.assets.find((x) => x.code === detail);
          if (!a) return null;
          const c = overview.courierAssets.find((x) => x.code === detail);
          const open = (m: 'send' | 'swap' | 'receive') => {
            setPreset(detail);
            setDetail(null);
            setModal(m);
          };
          return (
            <TokenDetail
              asset={a}
              usdc={(() => {
                const u = overview.assets.find((x) => x.code === 'USDC');
                return u?.issuer ? { code: 'USDC', issuer: u.issuer } : null;
              })()}
              courierAmount={c ? c.amount : null}
              network={state.network}
              explorer={state.explorer}
              onClose={() => setDetail(null)}
              onSend={() => open('send')}
              onSwap={() => open('swap')}
              onReceive={() => open('receive')}
            />
          );
        })()}
      {modal === 'send' && <Send assets={overview.assets} explorer={state.explorer} initialCode={preset} onClose={() => (setModal(null), setPreset(undefined))} onSent={refresh} />}
      {modal === 'move' && <MoveFunds initial="toVault" keeps={overview.courierKeeps} launch={courierLaunch} vaultAssets={overview.assets} courier={overview.courier} explorer={state.explorer} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'sweep' && <SweepAll waiting={deposits} keeps={overview.courierKeeps} unlisted={unlisted} explorer={state.explorer} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'swap' && <Swap assets={overview.assets} explorer={state.explorer} network={state.network} initialFrom={preset} onClose={() => (setModal(null), setPreset(undefined))} onSwapped={refresh} />}
      {modal === 'receive' && <Receive vault={overview.vault} courier={overview.courier} onClose={() => setModal(null)} />}
      {keyChange && (
        <RotationEnded
          end={keyChange}
          explorer={state.explorer}
          onClose={() => {
            setKeyChange(null);
            onStateChange();
            refresh();
          }}
        />
      )}
    </>
  );

  if (wide) {
    return (
      <div className="min-h-screen">
        {header}
        {pageNav}
        <main className="mx-auto flex max-w-[1200px] flex-wrap gap-6 px-8 py-7">
          <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
            {balanceCard}
            {actions}
            {banners}
            {tabs}
          </div>
          <aside className="flex flex-[1_1_300px] flex-col gap-4">
            {courierStrip}
            <Card className="border-accent/35 bg-accent/5 p-5 text-[13px] leading-relaxed text-soft">
              Your vault only obeys ML-DSA-87 signatures. Network fees still travel with an Ed25519 courier, which holds no power over your funds.
            </Card>
            {state.network === 'mainnet' && <WarnNote>Mainnet: the STEQ contracts are unaudited. Keep amounts small.</WarnNote>}
          </aside>
        </main>
        {modals}
        {accountsModal}
{settingsModal}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col gap-3 pb-4">
      {header}
      <div className="flex flex-col gap-3 px-4">
        {balanceCard}
        {actions}
        {courierStrip}
        {banners}
        {tabs}
      </div>
      {modals}
      {accountsModal}
{settingsModal}
    </div>
  );
}
