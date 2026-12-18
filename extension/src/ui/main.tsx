import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { call, type WalletState } from '../lib/messages';
import { Onboarding } from './screens/Onboarding';
import { Lock } from './screens/Lock';
import { Home } from './screens/Home';
import { Spinner } from './components';

function App({ wide }: { wide: boolean }) {
  const [state, setState] = useState<WalletState | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  if (!state) {
    return <div className="flex min-h-screen items-center justify-center text-mute">{error ?? <Spinner />}</div>;
  }
  if (!state.hasWallet) return <Onboarding onDone={refresh} />;
  if (!state.unlocked) return <Lock onUnlocked={refresh} lockedUntil={state.lockedUntil} />;
  return <Home key={state.network} state={state} wide={wide} onStateChange={refresh} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App wide={document.body.dataset.layout === 'wide'} />
  </StrictMode>,
);
