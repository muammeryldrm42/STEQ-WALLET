import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { call, type WalletState } from '../lib/messages';
import { popupFillsScreen } from '../lib/browser';
import { layout, openFullPage } from './layout';
import { Onboarding } from './screens/Onboarding';
import { Lock } from './screens/Lock';
import { Home } from './screens/Home';
import { Spinner } from './components';

function App() {
  const [state, setState] = useState<WalletState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'opened' | 'failed' | null>(null);

  const refresh = useCallback(async (passive = false) => {
    try {
      setState(await call<WalletState>({ type: 'state' }, { passive }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Re-check when another STEQ page locks, unlocks or switches network. This is an
    // automatic refresh (passive), and the session's own activity time is ignored, so
    // it can never keep the wallet unlocked or call itself in a loop.
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'session' && Object.keys(changes).every((k) => k === 'lastActivity')) return;
      if (area === 'local' || area === 'session') void refresh(true);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [refresh]);

  // the setup shows recovery words or asks for them, and the popup would close halfway: it opens in a tab
  const setupInTab = layout === 'popup' && state !== null && !state.hasWallet && tab !== 'failed';
  useEffect(() => {
    // the popup is gone by then, but a phone's browser may leave it open on top of the tab, or open no tab from here
    if (setupInTab) openFullPage().then(() => setTab('opened'), () => setTab('failed'));
  }, [setupInTab]);

  if (!state || setupInTab) {
    return <div className="flex min-h-screen items-center justify-center p-6 text-center text-mute">{error ?? (tab ? 'STEQ is open in a tab. Close this window to go on there.' : <Spinner />)}</div>;
  }
  if (!state.hasWallet) return <Onboarding onDone={refresh} />;
  if (!state.unlocked) return <Lock onUnlocked={refresh} lockedUntil={state.lockedUntil} />;
  return <Home key={state.network} state={state} wide={layout === 'wide'} onStateChange={refresh} />;
}

if (popupFillsScreen) document.documentElement.classList.replace('popup', 'popup-phone');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
