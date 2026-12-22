import { useEffect, useState } from 'react';
import { call, type Contact } from '../../lib/messages';
import { Button, ErrorNote, inputClass, short } from '../components';

/** Loads the address book and keeps it fresh after changes. */
export function useContacts() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const reload = () =>
    call<Contact[]>({ type: 'listContacts' })
      .then(setContacts)
      .catch(() => setContacts([]));
  useEffect(() => {
    void reload();
  }, []);
  return { contacts, reload };
}

/** Small form that saves one address under a name. */
export function SaveContactForm({
  address,
  memo,
  memoType,
  onSaved,
  compact = false,
}: {
  address?: string;
  /** for an exchange: the memo that goes with the address, saved with it */
  memo?: string;
  memoType?: 'text' | 'id';
  onSaved: (c: Contact) => void;
  compact?: boolean;
}) {
  const [name, setName] = useState('');
  const [addr, setAddr] = useState(address ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const c = await call<Contact>({ type: 'saveContact', name, address: addr, ...(memo ? { memo, memoType } : {}) });
          setName('');
          if (!address) setAddr('');
          onSaved(c);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {!address && (
        <input
          aria-label="Contact address"
          placeholder="G..., C... or M... address"
          className={`${inputClass} font-mono text-[12.5px]`}
          spellCheck={false}
          autoComplete="off"
          value={addr}
          onChange={(e) => setAddr(e.target.value.trim())}
        />
      )}
      <div className="flex gap-2">
        <input aria-label="Contact name" placeholder="Name" maxLength={32} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="secondary" busy={busy} disabled={!name.trim() || !addr}>
          {compact ? 'Save' : 'Add'}
        </Button>
      </div>
      <ErrorNote error={error} />
    </form>
  );
}

/** Address book management, shown in Settings. */
export function AddressBook() {
  const { contacts, reload } = useContacts();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      {contacts.length === 0 ? (
        <p className="text-[13px] text-mute">No saved addresses yet. Saved contacts skip the first-time warning, and any address that only looks like one of them is flagged as a scam.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[13px] font-medium">{c.name}</span>
                <span className="font-mono text-[11.5px] text-mute" title={c.address}>
                  {short(c.address, 6, 6)}
                  {c.memo ? ` · memo ${c.memo}` : ''}
                </span>
              </div>
              <button
                type="button"
                className="shrink-0 text-xs text-bad hover:underline"
                onClick={async () => {
                  setError(null);
                  try {
                    await call({ type: 'removeContact', id: c.id });
                    await reload();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={error} />
      <SaveContactForm onSaved={() => void reload()} />
    </div>
  );
}
