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

  const refresh = useCallback(async () => {
    try {
      setState(await call<WalletState>({ type: 'state' }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Re-check when another STEQ page locks, unlocks or switches network.
    const onChange = (_: unknown, area: string) => (area === 'local' || area === 'session') && void refresh();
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
