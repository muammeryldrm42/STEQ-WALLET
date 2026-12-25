import { useEffect, useState } from 'react';
import { call, type CourierNft, type NftCollection, type NftList, type NftSendPreview } from '../../lib/messages';
import { AddressText, Button, ErrorNote, Field, inputClass, Modal, short, ShieldBadge, TxLink, WarnNote } from '../components';
import { useContacts } from './AddressBook';

interface Meta {
  name?: string;
  description?: string;
  image?: string;
  attributes?: { trait_type?: string; value?: string | number }[];
}

/** ipfs:// becomes a public gateway URL; only https, ipfs and data images are used. */
export function resolve(uri: string | null | undefined): string | null {
  if (!uri) return null;
  if (uri.startsWith('ipfs://')) return `https://ipfs.io/ipfs/${uri.slice(7).replace(/^ipfs\//, '')}`;
  if (uri.startsWith('https://') || uri.startsWith('data:image/')) return uri;
  return null;
}

/** Metadata stored on chain as a data: URI (base64 or plain JSON). */
function inlineMeta(uri: string): Meta | null {
  try {
    const comma = uri.indexOf(',');
    const head = uri.slice(0, comma);
    const body = uri.slice(comma + 1);
    const text = head.endsWith(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))) : decodeURIComponent(body);
    return JSON.parse(text) as Meta;
  } catch {
    return null;
  }
}

const metaCache = new Map<string, Promise<Meta | null>>();
function loadMeta(uri: string | null): Promise<Meta | null> {
  if (uri?.startsWith('data:application/json')) return Promise.resolve(inlineMeta(uri));
  const url = resolve(uri);
  if (!url || url.startsWith('data:')) return Promise.resolve(null);
  if (!metaCache.has(url)) {
    metaCache.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<Meta>) : null))
        .catch(() => null),
    );
  }
  return metaCache.get(url)!;
}

export function useMeta(uri: string | null) {
  const [meta, setMeta] = useState<Meta | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void loadMeta(uri).then((m) => live && setMeta(m));
    return () => {
      live = false;
    };
  }, [uri]);
  return meta;
}

export function NftImage({ src, alt }: { src: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken)
    return <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-bg text-xs text-mute">No image</div>;
  return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="aspect-square w-full rounded-xl bg-bg object-cover" />;
}

function Tile({ col, id, uri, onOpen }: { col: NftCollection; id: number; uri: string | null; onOpen: () => void }) {
  const meta = useMeta(uri);
  return (
    <button type="button" onClick={onOpen} className="flex flex-col items-stretch gap-1.5 rounded-xl p-1 text-left hover:bg-card2/60" aria-label={`${col.name} #${id}`}
      data-collection={col.contract}>
      <NftImage src={resolve(meta?.image)} alt={meta?.name ?? `${col.name} #${id}`} />
      <span className="truncate px-1 text-[12.5px] font-semibold">{meta?.name ?? `${col.name} #${id}`}</span>
      <span className="px-1 text-[11px] text-mute">#{id}</span>
    </button>
  );
}

/** One NFT on the courier, with its button to the vault. */
function CourierRow({ nft, explorer, onMoved }: { nft: CourierNft; explorer: string; onMoved: () => void }) {
  const meta = useMeta(nft.uri);
  const [busy, setBusy] = useState(false);
  const [hash, setHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = meta?.name ?? `${nft.name} #${nft.id}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <div className="w-12 shrink-0">
          <NftImage src={resolve(meta?.image)} alt={title} />
        </div>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[13px] font-semibold">{title}</span>
          <a className="font-mono text-[11px] text-mute hover:underline" href={`${explorer}/contract/${nft.contract}`} target="_blank" rel="noreferrer">
            {short(nft.contract, 6, 6)}
          </a>
        </div>
        {hash ? (
          <span className="ml-auto shrink-0 text-xs font-medium text-good">In your vault</span>
        ) : (
          <Button
            variant="secondary"
            className="ml-auto min-h-9 shrink-0 px-3 text-xs"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                setHash(await call<string>({ type: 'moveCourierNft', contract: nft.contract, tokenId: nft.id, name: nft.name }));
                onMoved();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Move to vault
          </Button>
        )}
      </div>
      {hash && <TxLink explorer={explorer} hash={hash} />}
      <ErrorNote error={error} />
    </div>
  );
}

/** NFTs held by the vault: collections found from events, added by hand, and the testnet demo. */
export function Nfts({ explorer, network }: { explorer: string; network: string }) {
  const [list, setList] = useState<NftList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);
  const [mintHash, setMintHash] = useState<string | null>(null);
  const [mintError, setMintError] = useState<string | null>(null);
  const [adding, setAdding] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ col: NftCollection; id: number; uri: string | null } | null>(null);
  const [showSpam, setShowSpam] = useState(false);

  const load = async (rounds = 4): Promise<void> => {
    try {
      const l = await call<NftList>({ type: 'nfts' }, { passive: rounds < 4 });
      setList(l);
      setError(null);
      if (l.more && !l.scanError && rounds > 1) await load(rounds - 1); // after a longer break the search goes on
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // looked up separately, so a slow search never holds back the vault's own NFTs
  const [onCourier, setOnCourier] = useState<CourierNft[]>([]);
  useEffect(() => {
    let live = true;
    setOnCourier([]);
    void load();
    call<CourierNft[]>({ type: 'courierNfts' }).then(
      (n) => live && setOnCourier(n),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` always asks for the network in use
  }, [network]);

  if (error) return <ErrorNote error={error} />;
  if (!list) return <p className="py-6 text-center text-mute">Loading NFTs…</p>;
  const clean = list.collections.filter((c) => !c.spam);
  const spam = list.collections.filter((c) => c.spam && c.tokens.length > 0);
  const total = clean.reduce((s, c) => s + c.tokens.length, 0);
  const spamTotal = spam.reduce((s, c) => s + c.tokens.length, 0);

  return (
    <div className="flex flex-col gap-5 pt-1">
      {list.scanError && <p className="text-xs text-mute">Could not search the network for new NFTs right now; known collections are shown.</p>}
      {onCourier.length > 0 && (
        <section className="flex flex-col gap-3 rounded-xl border border-accent/40 p-4">
          <div className="flex flex-col gap-1">
            <span className="text-[13.5px] font-semibold">On your courier</span>
            <p className="text-xs leading-relaxed text-mute">
              Sent to your G address, so not protected by ML-DSA-87 yet. The courier pays the fee and signs only the transfer itself.
            </p>
          </div>
          {onCourier.map((n) => (
            <CourierRow key={`${n.contract}-${n.id}`} nft={n} explorer={explorer} onMoved={() => (void load(), setTimeout(() => void load(), 6000))} />
          ))}
        </section>
      )}
      {total === 0 && <p className="py-4 text-center text-[13px] text-mute">No NFTs in your vault yet.</p>}

      {clean
        .filter((c) => c.tokens.length > 0)
        .map((c) => (
          <section key={c.contract} className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[13.5px] font-semibold">
                  {c.name} {c.symbol && <span className="font-normal text-mute">· {c.symbol}</span>}
                </span>
                <a className="font-mono text-[11px] text-mute hover:underline" href={`${explorer}/contract/${c.contract}`} target="_blank" rel="noreferrer">
                  {short(c.contract, 6, 6)}
                </a>
              </div>
              <span className="text-xs text-mute">
                {c.tokens.length}
                {c.balance > c.tokens.length ? ` of ${c.balance}` : ''}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {c.tokens.map((t) => (
                <Tile key={t.id} col={c} id={t.id} uri={t.uri} onOpen={() => setOpen({ col: c, id: t.id, uri: t.uri })} />
              ))}
            </div>
            {!c.enumerable && c.balance > c.tokens.length && (
              <p className="text-[11.5px] text-mute">This collection cannot list your tokens, so only the ones STEQ saw arrive are shown.</p>
            )}
          </section>
        ))}

      {list.demo && (
        <section className="flex flex-col gap-2 rounded-xl border border-line p-4">
          <span className="text-[13.5px] font-semibold">STEQ Genesis</span>
          <p className="text-[12.5px] text-soft">
            Mint a free STEQ logo NFT into your vault, as many as you like. The artwork is drawn by the contract itself, fully on chain. The vault signs the mint with
            ML-DSA-87; your courier pays only the network fee.
          </p>
          <Button
            variant="secondary"
            busy={minting}
            onClick={async () => {
              setMinting(true);
              setMintError(null);
              try {
                setMintHash(await call<string>({ type: 'mintDemoNft' }));
                await load();
              } catch (e) {
                setMintError((e as Error).message);
              } finally {
                setMinting(false);
              }
            }}
          >
            Free test mint
          </Button>
          <ErrorNote error={mintError} />
          {mintHash && <TxLink explorer={explorer} hash={mintHash} label="Mint transaction" />}
        </section>
      )}

      {spamTotal > 0 && (
        <section className="flex flex-col gap-2 rounded-xl border border-bad/30 p-3">
          <button type="button" className="flex items-center justify-between text-left" onClick={() => setShowSpam((v) => !v)}>
            <span className="text-[13px] font-semibold text-bad">Spam NFTs ({spamTotal})</span>
            <span className="text-xs text-mute">{showSpam ? 'Hide' : 'Show'}</span>
          </button>
          <p className="text-[11.5px] text-mute">
            Anyone can send an NFT to your vault. These look like spam or scams: do not visit links in them, and do not try to sell or send them. STEQ will not sign a transfer that asks for anything more than the NFT itself.
          </p>
          {showSpam &&
            spam.map((c) => (
              <div key={c.contract} className="flex flex-col gap-2 pt-2">
                <div className="flex flex-col">
                  <span className="text-[13px] font-semibold">{c.name}</span>
                  <a className="font-mono text-[11px] text-mute hover:underline" href={`${explorer}/contract/${c.contract}`} target="_blank" rel="noreferrer">
                    {short(c.contract, 6, 6)}
                  </a>
                  <span className="text-[11.5px] text-bad">{c.spam}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {c.tokens.map((t) => (
                    <Tile key={t.id} col={c} id={t.id} uri={t.uri} onOpen={() => setOpen({ col: c, id: t.id, uri: t.uri })} />
                  ))}
                </div>
              </div>
            ))}
        </section>
      )}

      <section className="flex flex-col gap-2">
        <span className="text-xs font-semibold tracking-wide text-mute uppercase">Add a collection</span>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setAddBusy(true);
            setAddError(null);
            try {
              await call({ type: 'addNftCollection', contract: adding });
              setAdding('');
              await load();
            } catch (err) {
              setAddError((err as Error).message);
            } finally {
              setAddBusy(false);
            }
          }}
        >
          <input
            aria-label="NFT collection contract"
            className={`${inputClass} font-mono text-[12px]`}
            placeholder="C... NFT contract"
            spellCheck={false}
            value={adding}
            onChange={(e) => setAdding(e.target.value.trim())}
          />
          <Button type="submit" variant="secondary" busy={addBusy} disabled={!adding}>
            Add
          </Button>
        </form>
        <ErrorNote error={addError} />
        {list.collections
          .filter((c) => c.added)
          .map((c) => (
            <div key={c.contract} className="flex items-center justify-between text-[12.5px]">
              <span className="text-soft">
                {c.name} <span className="font-mono text-mute">{short(c.contract)}</span>
              </span>
              <button type="button" className="text-xs text-bad hover:underline" onClick={async () => (await call({ type: 'removeNftCollection', contract: c.contract }), void load())}>
                Remove
              </button>
            </div>
          ))}
        <p className="text-[11.5px] text-mute">
          NFTs that follow SEP-50 (OpenZeppelin NonFungibleToken) show up here. Metadata stored on chain is read directly; otherwise it is loaded from the address the NFT contract points to (https or IPFS).
        </p>
      </section>

      {open && <NftDetail {...open} explorer={explorer} onClose={() => setOpen(null)} onSent={() => (setOpen(null), void load())} />}
    </div>
  );
}

function NftDetail({
  col,
  id,
  uri,
  explorer,
  onClose,
  onSent,
}: {
  col: NftCollection;
  id: number;
  uri: string | null;
  explorer: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const meta = useMeta(uri);
  const { contacts } = useContacts();
  const [sending, setSending] = useState(false);
  const [to, setTo] = useState('');
  const [preview, setPreview] = useState<NftSendPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const title = meta?.name ?? `${col.name} #${id}`;
  const contact = contacts.find((c) => c.address === to);

  return (
    <Modal title={title} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {col.spam && <WarnNote>Likely spam or a scam: {col.spam} Do not follow any link or instruction in it.</WarnNote>}
        <NftImage src={resolve(meta?.image)} alt={title} />
        {hash ? (
          <div className="flex flex-col items-center gap-2 py-2 text-center">
            <p className="text-[14px] font-semibold text-good">Sent. Your vault signed it with ML-DSA-87.</p>
            <TxLink explorer={explorer} hash={hash} />
            <Button className="mt-2 w-full" onClick={onSent}>
              Done
            </Button>
          </div>
        ) : preview ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1 rounded-xl bg-bg p-3 text-[13px]">
              <span className="text-xs text-mute">To</span>
              {preview.contactName && <span className="font-medium text-good">{preview.contactName} (saved contact)</span>}
              <AddressText value={preview.to} />
              <span className="mt-1 text-xs text-mute">Maximum network fee (paid by courier): {preview.feeXlm} XLM · usually lower</span>
            </div>
            <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-mute">Your vault authorizes exactly</span>
                <ShieldBadge />
              </div>
              {preview.calls.map((c, i) => (
                <code key={i} className="text-[12.5px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-soft">
                  {c}
                </code>
              ))}
            </div>
            {preview.warnings.map((w, i) => (
              <WarnNote key={i}>{w}</WarnNote>
            ))}
            <ErrorNote error={error} />
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setPreview(null)} disabled={busy}>
                Back
              </Button>
              <Button
                className="flex-1"
                busy={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    setHash(await call<string>({ type: 'confirmNftSend', id: preview.id }));
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Sign and send
              </Button>
            </div>
          </div>
        ) : sending ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                setPreview(await call<NftSendPreview>({ type: 'prepareNftSend', contract: col.contract, tokenId: id, to, name: col.name }));
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="Recipient (G... or C... address)" hint={contact ? <span className="text-good">Saved contact: {contact.name}</span> : undefined}>
              <input className={`${inputClass} font-mono text-[12.5px]`} spellCheck={false} autoComplete="off" value={to} onChange={(e) => setTo(e.target.value.trim())} />
            </Field>
            {contacts.length > 0 && !contact && (
              <div className="flex flex-wrap gap-1.5">
                {contacts.slice(0, 6).map((c) => (
                  <button key={c.id} type="button" onClick={() => setTo(c.address)} className="rounded-full border border-line px-2.5 py-1 text-xs text-soft hover:text-ink">
                    {c.name}
                  </button>
                ))}
              </div>
            )}
            <ErrorNote error={error} />
            <div className="flex gap-2">
              <Button type="button" variant="secondary" className="flex-1" onClick={() => setSending(false)}>
                Cancel
              </Button>
              <Button type="submit" className="flex-1" busy={busy} disabled={!to}>
                Review
              </Button>
            </div>
          </form>
        ) : (
          <>
            {meta?.description && <p className="text-[13px] leading-relaxed text-soft">{meta.description}</p>}
            {meta?.attributes && meta.attributes.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {meta.attributes.slice(0, 8).map((a, i) => (
                  <div key={i} className="rounded-lg bg-bg px-3 py-2">
                    <div className="text-[10.5px] text-mute uppercase">{a.trait_type ?? 'Trait'}</div>
                    <div className="truncate text-[12.5px] font-medium">{String(a.value ?? '')}</div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-col gap-1 text-[12.5px]">
              <div className="flex justify-between">
                <span className="text-mute">Collection</span>
                <span className="text-soft">{col.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-mute">Token id</span>
                <span className="text-soft">#{id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-mute">Contract</span>
                <a className="font-mono text-soft hover:underline" href={`${explorer}/contract/${col.contract}`} target="_blank" rel="noreferrer">
                  {short(col.contract, 6, 6)}
                </a>
              </div>
            </div>
            <Button onClick={() => setSending(true)}>Send</Button>
          </>
        )}
      </div>
    </Modal>
  );
}
