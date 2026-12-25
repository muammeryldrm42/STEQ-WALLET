import { useMemo, useState } from 'react';
import { passwordStrength } from '../../../../core/password-strength.mjs';
import { call } from '../../lib/messages';
import { Button, CopySeed, ErrorNote, Field, inputClass, Logo, WarnNote } from '../components';

type Step = 'welcome' | 'show' | 'verify' | 'password' | 'restore';

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<Step>('welcome');
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function startCreate() {
    setError(null);
    try {
      setPhrase(await call<string>({ type: 'newMnemonic' }));
      setStep('show');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-6 px-5 py-8">
      {step === 'welcome' && (
        <>
          <div className="mt-6 flex flex-col items-center gap-4 text-center">
            <Logo size={64} />
            <h1 className="font-display text-3xl font-bold tracking-[0.04em]">STEQ</h1>
            <p className="max-w-xs text-[15px] leading-relaxed text-soft">
              A Stellar wallet whose funds can only move with a post-quantum ML-DSA-87 signature.
            </p>
          </div>
          <div className="mt-auto flex flex-col gap-3">
            <Button onClick={startCreate}>Create a new wallet</Button>
            <Button variant="secondary" onClick={() => setStep('restore')}>
              I have a seed phrase
            </Button>
            <ErrorNote error={error} />
          </div>
        </>
      )}
      {step === 'show' && <ShowPhrase phrase={phrase} onBack={() => setStep('welcome')} onNext={() => setStep('verify')} />}
      {step === 'verify' && <VerifyPhrase phrase={phrase} onBack={() => setStep('show')} onNext={() => setStep('password')} />}
      {step === 'password' && <PasswordStep phrase={phrase} onDone={onDone} onBack={() => setStep('verify')} />}
      {step === 'restore' && <Restore onDone={onDone} onBack={() => setStep('welcome')} />}
    </div>
  );
}

function StepHeader({ title, onBack, children }: { title: string; onBack: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={onBack} className="self-start text-[13px] text-mute hover:text-ink">
        ‹ Back
      </button>
      <h1 className="font-display text-2xl font-semibold">{title}</h1>
      {children && <p className="text-[13.5px] leading-relaxed text-soft">{children}</p>}
    </div>
  );
}

export function ShowPhrase({ phrase, onBack, onNext, onReveal }: { phrase: string; onBack: () => void; onNext: () => void; onReveal?: () => void }) {
  const [revealed, setRevealed] = useState(false);
  const words = phrase.split(' ');
  return (
    <>
      <StepHeader title="Your seed phrase" onBack={onBack}>
        These 24 words are the only way to recover your vault. Write them on paper, in order. Anyone who has them owns your funds.
      </StepHeader>
      <div className="relative">
        {/* until they are revealed the words are not in the page at all, so nothing else can read them either */}
        <ol aria-hidden={!revealed} className={`grid grid-cols-3 gap-2 rounded-2xl border border-line bg-card p-4 ${revealed ? '' : 'seed-blur'}`}>
          {words.map((w, i) => (
            <li key={i} className="flex gap-1.5 rounded-lg bg-bg px-2 py-1.5 text-[13px]">
              <span className="w-5 text-right text-faint">{i + 1}</span>
              <span className="font-medium">{revealed ? w : 'xxxxxx'}</span>
            </li>
          ))}
        </ol>
        {!revealed && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Button
              variant="secondary"
              onClick={() => {
                setRevealed(true);
                onReveal?.();
              }}
            >
              Reveal words
            </Button>
          </div>
        )}
      </div>
      {revealed && (
        <CopySeed phrase={phrase}>Paper is safer than a copy.</CopySeed>
      )}
      <WarnNote>Never type these words into a website or share them with anyone. STEQ will never ask for them.</WarnNote>
      <Button className="mt-auto" disabled={!revealed} onClick={onNext}>
        I wrote them down
      </Button>
    </>
  );
}

export function VerifyPhrase({
  phrase,
  busy = false,
  failed = null,
  onBack,
  onNext,
}: {
  phrase: string;
  /** the next step is being prepared */
  busy?: boolean;
  /** why it could not be prepared */
  failed?: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const words = phrase.split(' ');
  const picks = useMemo(() => {
    const idx = new Set<number>();
    const rnd = new Uint32Array(8);
    crypto.getRandomValues(rnd);
    for (const r of rnd) {
      idx.add(r % 24);
      if (idx.size === 3) break;
    }
    return [...idx].sort((a, b) => a - b);
  }, []);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [error, setError] = useState<string | null>(null);

  function check() {
    const ok = picks.every((p, i) => answers[i].trim().toLowerCase() === words[p]);
    setError(ok ? null : 'One or more words do not match. Check your paper and try again.');
    if (ok) onNext();
  }

  return (
    <>
      <StepHeader title="Check your backup" onBack={onBack}>
        Type the requested words from your paper.
      </StepHeader>
      <div className="flex flex-col gap-3">
        {picks.map((p, i) => (
          <Field key={p} label={`Word #${p + 1}`}>
            <input
              className={inputClass}
              autoComplete="off"
              spellCheck={false}
              value={answers[i]}
              onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))}
            />
          </Field>
        ))}
      </div>
      <ErrorNote error={error ?? failed} />
      <Button className="mt-auto" busy={busy} onClick={check} disabled={answers.some((a) => !a.trim())}>
        Continue
      </Button>
    </>
  );
}

const STRENGTH = {
  1: 'Weak. Known words, names, years and 123 are tried first. Four or five random words are much harder to guess.',
  2: 'Fair. One or two more random words make it much harder to guess.',
  3: 'Good',
  4: 'Strong',
};

export function PasswordForm({ busy, onSubmit, cta, label = 'Password' }: { busy: boolean; onSubmit: (pw: string) => void; cta: string; label?: string }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const long = pw.length >= 10;
  const strength = passwordStrength(pw);
  const valid = long && pw === pw2;
  return (
    <form
      className="flex flex-1 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit(pw);
      }}
    >
      <Field label={`${label} (at least 10 characters)`} hint={pw && <span className={strength === 1 ? 'text-warn' : ''}>Strength: {long ? STRENGTH[strength] : 'Too short'}</span>}>
        <input type="password" className={inputClass} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      </Field>
      <Field label="Repeat password" hint={pw2 && pw !== pw2 ? 'Passwords do not match' : undefined}>
        <input type="password" className={inputClass} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </Field>
      <p className="text-[12.5px] leading-relaxed text-mute">
        The password encrypts your seed on this computer with Argon2id and AES-256-GCM. It cannot recover your wallet: only the seed phrase can.
      </p>
      <Button type="submit" className="mt-auto" disabled={!valid} busy={busy}>
        {cta}
      </Button>
    </form>
  );
}

function PasswordStep({ phrase, onDone, onBack }: { phrase: string; onDone: () => void; onBack: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <StepHeader title="Set a password" onBack={onBack}>
        You will use it to unlock STEQ in this browser.
      </StepHeader>
      <ErrorNote error={error} />
      <PasswordForm
        busy={busy}
        cta="Create wallet"
        onSubmit={async (password) => {
          setBusy(true);
          setError(null);
          try {
            await call({ type: 'importWallet', mnemonic: phrase, password });
            onDone();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

function Restore({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = phrase.trim() ? phrase.trim().split(/\s+/).length : 0;
  return (
    <>
      <StepHeader title="Restore from seed phrase" onBack={onBack}>
        Your vault address is derived from the phrase, so your funds appear as soon as you restore. If you changed your vault's key to these words, STEQ finds the vault through the on-chain vault directory.
      </StepHeader>
      <p className="text-xs leading-relaxed text-mute">
        Coming from Freighter (now Varial) or another wallet? Any Stellar wallet that gave you 12 or 24 words (SEP-0005) works: enter them here. Your old G address becomes the courier, and one tap moves its XLM and every token STEQ
        lists into your new quantum-safe vault.
      </p>
      <p className="text-xs leading-relaxed text-mute">Had more than one account? Create them again from the account menu: the same words bring back the same vaults.</p>
      <Field label={`Seed phrase (${count} ${count === 1 ? 'word' : 'words'}, 12 or 24)`}>
        <textarea
          className={`${inputClass} h-28 resize-none py-2`}
          spellCheck={false}
          autoComplete="off"
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
        />
      </Field>
      <ErrorNote error={error} />
      <PasswordForm
        busy={busy}
        cta="Restore wallet"
        onSubmit={async (password) => {
          setBusy(true);
          setError(null);
          try {
            await call({ type: 'importWallet', mnemonic: phrase, password, restored: true });
            onDone();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
