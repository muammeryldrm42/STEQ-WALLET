import { useState } from 'react';
import { call } from '../../lib/messages';
import { Button, ErrorNote, inputClass, Logo } from '../components';

export function Lock({ onUnlocked, lockedUntil }: { onUnlocked: () => void; lockedUntil: number | null }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    lockedUntil ? `Too many attempts. Try again in ${Math.ceil((lockedUntil - Date.now()) / 1000)} s.` : null,
  );
  return (
    <form
      className="mx-auto flex min-h-screen w-full max-w-sm flex-col items-center justify-center gap-5 px-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await call({ type: 'unlock', password: pw });
          onUnlocked();
        } catch (err) {
          setError((err as Error).message === 'wrong password' ? 'Wrong password.' : (err as Error).message);
          setPw('');
        } finally {
          setBusy(false);
        }
      }}
    >
      <Logo size={56} />
      <h1 className="font-display text-2xl font-semibold">Welcome back</h1>
      <input
        type="password"
        autoFocus
        aria-label="Password"
        placeholder="Password"
        className={inputClass}
        autoComplete="current-password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
      />
      <ErrorNote error={error} />
      <Button type="submit" className="w-full" disabled={!pw} busy={busy}>
        Unlock
      </Button>
      <p className="text-center text-[12px] text-mute">Unlocking takes a moment: the key is protected with Argon2id.</p>
    </form>
  );
}
