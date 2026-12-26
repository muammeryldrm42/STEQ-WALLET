import { useEffect, useState } from 'react';
import { call, type AccountSummary } from '../../lib/messages';
import { amountText, Button, ErrorNote, Field, inputClass, Modal, short, Spinner, WarnNote } from '../components';
import { openWords } from '../layout';

/** Short word for accounts whose words are not the ones new accounts come from. */
export const WORDS_LABEL: Record<AccountSummary['words'], string> = { main: '', old: 'old words', other: 'imported' };

/** Header button that shows the active account and opens the account list. */
export function AccountButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Accounts, current: ${name}`}
      className="flex h-9 max-w-[150px] items-center gap-1.5 rounded-full border border-line2 bg-card pr-2.5 pl-3 text-xs text-ink hover:border-accent/60"
    >
      <span className="truncate font-medium">{name}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
  );
}

type View = 'list' | 'add' | 'import' | { rename: AccountSummary } | { remove: AccountSummary };

export function Accounts({ start, onClose, onChanged }: { start: 'list' | 'import'; onClose: () => void; onChanged: () => void }) {
  const [list, setList] = useState<AccountSummary[] | null>(null);
  const [view, setView] = useState<View>(start);
  const [name, setName] = useState('');
  const [mnemonic, setMnemonic] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setList(await call<AccountSummary[]>({ type: 'listAccounts' }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function run(label: string, fn: () => Promise<unknown>, close = true) {
    setBusy(label);
    setError(null);
    try {
      await fn();
      onChanged();
      if (close) onClose();
      else {
        setView('list');
        await load();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function go(v: View) {
    setError(null);
    setName(typeof v === 'object' && 'rename' in v ? v.rename.name : '');
    setMnemonic('');
    setPassword('');
    setView(v);
  }

  if (view === 'add') {
    return (
      <Modal title="Add account" onClose={onClose}>
        <div className="flex flex-col gap-3">
          <form
            className="flex flex-col gap-3 rounded-xl border border-line p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run('new', () => call({ type: 'addAccount', name }));
            }}
          >
            <span className="font-semibold">Create a new account</span>
            <p className="text-xs leading-relaxed text-mute">
              {list && list.some((a) => a.words !== 'main')
                ? `Derived from the words of ${list.filter((a) => a.words === 'main').map((a) => a.name).join(', ')}: its own ML-DSA-87 key, vault and courier. Those words back it up.`
                : 'Derived from your current 24 words: its own ML-DSA-87 key, vault and courier. Your existing seed phrase backs it up.'}
            </p>
            <Field label="Name (optional)">
              <input className={inputClass} maxLength={24} value={name} onChange={(e) => setName(e.target.value)} placeholder="Savings" />
            </Field>
            <Button type="submit" busy={busy === 'new'}>
              Create account
            </Button>
          </form>
          <button type="button" onClick={() => openWords('import', () => go('import'))} className="flex items-center justify-between rounded-xl border border-line p-4 text-left hover:border-line2">
            <span className="flex flex-col gap-1">
              <span className="font-semibold">Import a seed phrase</span>
              <span className="text-xs text-mute">Add another STEQ wallet, or bring in Freighter (now Varial) or any other Stellar wallet that has 12 or 24 words.</span>
            </span>
            <span aria-hidden="true" className="text-mute">
              ›
            </span>
          </button>
          <ErrorNote error={error} />
          <Button variant="ghost" onClick={() => go('list')}>
            Back
          </Button>
        </div>
      </Modal>
    );
  }

  if (view === 'import') {
    return (
      <Modal title="Import a seed phrase" onClose={onClose}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('import', () => call({ type: 'importAccount', mnemonic, password, name }));
          }}
        >
          <Field label="Seed phrase (12 or 24 words, STEQ or another Stellar wallet)">
            <textarea
              className={`${inputClass} h-28 resize-none py-2 leading-relaxed`}
              spellCheck={false}
              autoComplete="off"
              value={mnemonic}
              onChange={(e) => setMnemonic(e.target.value)}
            />
          </Field>
          <Field label="Name (optional)">
            <input className={inputClass} maxLength={24} value={name} onChange={(e) => setName(e.target.value)} placeholder="Imported" />
          </Field>
          <Field label="Your wallet password">
            <input className={inputClass} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <WarnNote>This seed phrase is not covered by your main 24 words. Keep its own backup.</WarnNote>
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => go('add')} disabled={busy !== null}>
              Back
            </Button>
            <Button type="submit" className="flex-1" busy={busy === 'import'} disabled={!mnemonic || !password}>
              Import
            </Button>
          </div>
        </form>
      </Modal>
    );
  }

  if (typeof view === 'object' && 'rename' in view) {
    return (
      <Modal title="Rename account" onClose={onClose}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('rename', () => call({ type: 'renameAccount', id: view.rename.id, name }), false);
          }}
        >
          <Field label="Name">
            <input className={inputClass} maxLength={24} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => go('list')}>
              Back
            </Button>
            <Button type="submit" className="flex-1" busy={busy === 'rename'} disabled={!name.trim()}>
              Save
            </Button>
          </div>
        </form>
      </Modal>
    );
  }

  if (typeof view === 'object' && 'remove' in view) {
    const a = view.remove;
    return (
      <Modal title="Remove account" onClose={onClose}>
        <div className="flex flex-col gap-3">
          <p className="text-[13px] leading-relaxed text-soft">
            {a.name} disappears from this browser. Its vault and funds stay on chain.
          </p>
          <WarnNote>
            {a.gone
              ? 'Its words are not in this browser any more. You need them to add it back.'
              : a.words === 'main' && list?.some((x) => x.id !== a.id && x.seedId === a.seedId)
                ? 'You can bring it back any time with Add account: it comes back with the same vault.'
                : a.words === 'old'
                  ? 'This account comes from your old words, the ones from before the vault key was changed. You need them to add it back.'
                  : 'This account has its own seed phrase. Without its words you cannot add it back.'}
          </WarnNote>
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => go('list')}>
              Back
            </Button>
            <Button className="flex-1" busy={busy === 'remove'} onClick={() => void run('remove', () => call({ type: 'removeAccount', id: a.id }), false)}>
              Remove
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Accounts" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {!list ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {list.map((a, i) => (
              <li key={a.id} className={`flex items-center gap-2 rounded-xl border p-3 ${a.active ? 'border-accent/60 bg-accent/5' : 'border-line'}`}>
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={() => (a.active ? onClose() : void run('select', () => call({ type: 'selectAccount', id: a.id })))}
                  disabled={busy !== null}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-card2 text-[13px] font-bold text-accent">{a.name.slice(0, 1).toUpperCase()}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-1.5 truncate font-semibold">
                      {a.name}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-mute">
                      {(a.gone || a.words !== 'main') && <span className="shrink-0 rounded bg-card2 px-1.5 py-0.5 text-[10px] font-medium">{a.gone ? 'words missing' : WORDS_LABEL[a.words]}</span>}
                      <span className="truncate font-mono">{a.vault ? short(a.vault) : 'no vault yet'}</span>
                    </span>
                  </span>
                  <span className="ml-auto shrink-0 text-right text-[13px]">{a.xlm !== null ? `${amountText(a.xlm)} XLM` : ''}</span>
                </button>
                <button type="button" aria-label={`Rename ${a.name}`} title="Rename" onClick={() => go({ rename: a })} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-mute hover:text-ink">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />
                  </svg>
                </button>
                {i > 0 && (
                  <button type="button" aria-label={`Remove ${a.name}`} title="Remove" onClick={() => go({ remove: a })} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-mute hover:text-bad">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />
                    </svg>
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <ErrorNote error={error} />
        <Button onClick={() => go('add')}>Add account</Button>
      </div>
    </Modal>
  );
}
