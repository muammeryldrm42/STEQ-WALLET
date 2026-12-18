import { useEffect, useMemo, useState } from 'react';
import { call, type MarketAction, type MarketCollection, type MarketData, type MarketListing, type MarketPreview, type NftList } from '../../lib/messages';
import { Button, Card, ErrorNote, Field, inputClass, Modal, short, ShieldBadge, Spinner, TxLink, usd, WarnNote } from '../components';
import { NftImage, resolve, useMeta } from './Nfts';

/** token_uri of one NFT, read through the background worker (cached there). */
function useTokenUri(contract: string, tokenId: number) {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    call<string | null>({ type: 'nftTokenUri', contract, tokenId }).then(
      (u) => live && setUri(u),
      () => live && setUri(null),
    );
    return () => {
      live = false;
    };
  }, [contract, tokenId]);
  return uri;
}

function TokenArt({ contract, tokenId, alt }: { contract: string; tokenId: number; alt: string }) {
  const meta = useMeta(useTokenUri(contract, tokenId));
  return <NftImage src={resolve(meta?.image)} alt={meta?.name ?? alt} />;
}

const priceNum = (l: MarketListing) => Number(l.price);

type View = { kind: 'home' } | { kind: 'collection'; contract: string } | { kind: 'sell' };

/**
 * The STEQ NFT marketplace (desktop page). Listings live in the marketplace
 * contract itself, so this page reads them straight from the ledger: no server,
 * no indexer, no fees. Every action is a vault call signed with ML-DSA-87.
 */
export function Market({ explorer, network }: { explorer: string; network: string }) {
  const [data, setData] = useState<MarketData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [open, setOpen] = useState<MarketListing | null>(null);
  const [pay, setPay] = useState<'all' | string>('all');
  const [scope, setScope] = useState<'steq' | 'all'>('steq');
  const [showSpam, setShowSpam] = useState(false);

  const load = () =>
    call<MarketData>({ type: 'market' }).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    setData(null);
    void load();
  }, [network]);

  if (error)
    return (
      <div className="flex flex-col items-center gap-3 py-16">
        <ErrorNote error={error} />
        <Button variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  if (!data)
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-mute">
        <Spinner />
        <span>Reading listings from the ledger…</span>
      </div>
    );
  if (!data.market) return <p className="py-16 text-center text-mute">The marketplace is not deployed on {network} yet.</p>;

  const inScope = <T extends { known: boolean; spam?: string | null }>(x: T) => !x.spam && (scope === 'all' || x.known);
  const listings = data.listings.filter((l) => inScope(l) && (pay === 'all' || l.payCode === pay));
  const collections = data.collections.filter(inScope);
  const spamListings = data.listings.filter((l) => l.spam);
  const featured = [...collections].sort((a, b) => b.listed + b.sales - (a.listed + a.sales)).slice(0, 4);

  return (
    <div className="flex flex-col gap-7">
      <nav className="flex flex-wrap items-center gap-2">
        {(
          [
            ['home', 'Explore'],
            ['sell', 'Sell'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setView({ kind: k })}
            className={`rounded-full px-4 py-2 text-sm ${view.kind === k ? 'bg-ink font-semibold text-bg' : 'border border-line text-soft hover:text-ink'}`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-xs text-mute">
          No fees · contract{' '}
          <a className="font-mono hover:underline" href={`${explorer}/contract/${data.market}`} target="_blank" rel="noreferrer">
            {short(data.market, 6, 6)}
          </a>
        </span>
      </nav>

      {view.kind === 'home' && (
        <>
          {featured.length > 0 && (
            <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {featured.map((c) => (
                <FeaturedCard key={c.contract} col={c} listings={data.listings} onOpen={() => setView({ kind: 'collection', contract: c.contract })} />
              ))}
            </section>
          )}

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-auto font-display text-xl font-semibold">Collections</h2>
              {(
                [
                  ['steq', 'STEQ collections'],
                  ['all', 'All collections'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" onClick={() => setScope(k)} className={`rounded-full px-3 py-1.5 text-xs ${scope === k ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`}>
                  {label}
                </button>
              ))}
            </div>
            {scope === 'all' && <p className="text-xs text-mute">Anyone can list any NFT contract here. Collections that STEQ does not ship are not checked by us.</p>}
            <div className="overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[640px] text-left text-[13px]">
                <thead className="text-xs text-mute">
                  <tr className="border-b border-line">
                    <th className="px-4 py-3 font-medium">Collection</th>
                    <th className="px-4 py-3 font-medium">Floor</th>
                    <th className="px-4 py-3 font-medium">Listed</th>
                    <th className="px-4 py-3 font-medium">Sales</th>
                    <th className="px-4 py-3 font-medium">Volume</th>
                  </tr>
                </thead>
                <tbody>
                  {collections.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-mute">
                        No collections to show.
                      </td>
                    </tr>
                  )}
                  {collections.map((c) => (
                    <tr key={c.contract} className="cursor-pointer border-b border-line last:border-0 hover:bg-card2/50" onClick={() => setView({ kind: 'collection', contract: c.contract })}>
                      <td className="px-4 py-3">
                        <span className="font-semibold">{c.name}</span> {c.known && <span className="ml-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10.5px] text-accent">STEQ</span>}
                        <div className="font-mono text-[11px] text-mute">{short(c.contract, 6, 6)}</div>
                      </td>
                      <td className="px-4 py-3">{c.floor ?? '—'}</td>
                      <td className="px-4 py-3">{c.listed}</td>
                      <td className="px-4 py-3">{c.sales}</td>
                      <td className="px-4 py-3">{c.volume.length ? c.volume.join(' · ') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="mr-auto font-display text-xl font-semibold">Listed now</h2>
              {['all', ...data.payTokens.map((t) => t.code)].map((k) => (
                <button key={k} type="button" onClick={() => setPay(k)} className={`rounded-full px-3 py-1.5 text-xs ${pay === k ? 'bg-card2 font-semibold text-ink' : 'text-mute hover:text-ink'}`}>
                  {k === 'all' ? 'All tokens' : k}
                </button>
              ))}
            </div>
            <ListingGrid listings={listings} onOpen={setOpen} empty="Nothing is listed yet. List one of your NFTs from the Sell tab." />
            {data.total > data.shown && <p className="text-xs text-mute">Showing {data.shown} of {data.total} active listings. STEQ collections are loaded from their own index (up to 1,000 listings each).</p>}
          </section>
          {spamListings.length > 0 && (
            <section className="flex flex-col gap-3 rounded-2xl border border-bad/30 p-4">
              <button type="button" className="flex items-center justify-between text-left" onClick={() => setShowSpam((v) => !v)}>
                <span className="font-display text-lg font-semibold text-bad">Spam listings ({spamListings.length})</span>
                <span className="text-xs text-mute">{showSpam ? 'Hide' : 'Show'}</span>
              </button>
              <p className="text-[12px] text-mute">
                These collections look like scams: fakes that use the STEQ name, or NFTs that try to take a hidden payment when they are delivered. STEQ refuses to sign a purchase that asks for more than the price.
              </p>
              {showSpam && <ListingGrid listings={spamListings} onOpen={setOpen} empty="" />}
            </section>
          )}
        </>
      )}

      {view.kind === 'collection' &&
        (() => {
          const c = data.collections.find((x) => x.contract === view.contract);
          const items = data.listings.filter((l) => l.nft === view.contract).sort((a, b) => priceNum(a) - priceNum(b));
          return (
            <section className="flex flex-col gap-5">
              <button type="button" className="self-start text-sm text-mute hover:text-ink" onClick={() => setView({ kind: 'home' })}>
                ← All collections
              </button>
              <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
                <div className="flex flex-col">
                  <h2 className="font-display text-3xl font-semibold">{c?.name ?? short(view.contract)}</h2>
                  <a className="font-mono text-xs text-mute hover:underline" href={`${explorer}/contract/${view.contract}`} target="_blank" rel="noreferrer">
                    {view.contract}
                  </a>
                </div>
                <Stat label="Floor" value={c?.floor ?? '—'} />
                <Stat label="Listed" value={String(c?.listed ?? 0)} />
                <Stat label="Sales" value={String(c?.sales ?? 0)} />
                <Stat label="Volume" value={c?.volume.length ? c.volume.join(' · ') : '—'} />
              </div>
              {c && !c.known && <WarnNote>STEQ does not know this collection. Anyone can create an NFT contract with any name: check the contract address before you buy.</WarnNote>}
              <ListingGrid listings={items} onOpen={setOpen} empty="No listings in this collection right now." />
            </section>
          );
        })()}

      {view.kind === 'sell' && <SellPanel explorer={explorer} network={network} payTokens={data.payTokens} myListings={data.listings.filter((l) => l.mine)} onOpen={setOpen} onDone={load} />}

      {open && (
        <ListingModal
          listing={open}
          explorer={explorer}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-mute">{label}</span>
      <span className="text-[15px] font-semibold">{value}</span>
    </div>
  );
}

function FeaturedCard({ col, listings, onOpen }: { col: MarketCollection; listings: MarketListing[]; onOpen: () => void }) {
  const cover = listings.find((l) => l.nft === col.contract);
  return (
    <button type="button" onClick={onOpen} className="group relative overflow-hidden rounded-2xl border border-line bg-card text-left">
      {cover ? (
        <TokenArt contract={cover.nft} tokenId={cover.tokenId} alt={col.name} />
      ) : (
        <div className="flex aspect-square w-full items-center justify-center bg-bg text-xs text-mute">No listings yet</div>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-4 pt-10">
        <div className="text-lg font-semibold text-white">{col.name}</div>
        <div className="text-xs text-white/70">{col.floor ? `Floor ${col.floor}` : `${col.sales} sales`}</div>
      </div>
    </button>
  );
}

function ListingGrid({ listings, onOpen, empty }: { listings: MarketListing[]; onOpen: (l: MarketListing) => void; empty: string }) {
  if (listings.length === 0) return <p className="rounded-2xl border border-dashed border-line py-10 text-center text-[13px] text-mute">{empty}</p>;
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {listings.map((l) => (
        <button key={l.id} type="button" onClick={() => onOpen(l)} className="flex flex-col gap-2 rounded-2xl border border-line bg-card p-2 text-left hover:border-line2" aria-label={`${l.collection} #${l.tokenId}`}>
          <TokenArt contract={l.nft} tokenId={l.tokenId} alt={`${l.collection} #${l.tokenId}`} />
          <div className="flex flex-col px-1 pb-1">
            <span className="truncate text-[13px] font-semibold">
              {l.collection} #{l.tokenId}
            </span>
            <span className="text-[13px]">
              {l.price} {l.payCode}
              {l.usd !== null && <span className="ml-1 text-xs text-mute">{usd(l.usd)}</span>}
            </span>
            {l.mine && <span className="text-[11px] text-accent">Your listing</span>}
          </div>
        </button>
      ))}
    </div>
  );
}

/** Review an action, then sign it with the vault. Shared by buy, cancel, reprice and list. */
function useMarketAction(onDone: () => void) {
  const [preview, setPreview] = useState<MarketPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const prepare = async (a: MarketAction) => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await call<MarketPreview>({ type: 'prepareMarket', ...a }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      setHash(await call<string>({ type: 'confirmMarket', id: preview.id }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { preview, setPreview, busy, error, hash, prepare, confirm, onDone };
}

function Review({ act, explorer, done }: { act: ReturnType<typeof useMarketAction>; explorer: string; done: string }) {
  if (act.hash)
    return (
      <div className="flex flex-col items-center gap-2 py-2 text-center">
        <p className="text-[14px] font-semibold text-good">{done} Your vault signed it with ML-DSA-87.</p>
        <TxLink explorer={explorer} hash={act.hash} />
        <Button className="mt-2 w-full" onClick={act.onDone}>
          Done
        </Button>
      </div>
    );
  const p = act.preview!;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5 rounded-xl bg-bg p-3 text-[13px]">
        {p.details.map((d) => (
          <div key={d.label} className="flex justify-between gap-3">
            <span className="text-mute">{d.label}</span>
            <span className="text-right break-all text-soft">{d.value}</span>
          </div>
        ))}
        <span className="mt-1 text-xs text-mute">Maximum network fee (paid by courier): {p.feeXlm} XLM · usually lower</span>
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
        <div className="flex items-center justify-between">
          <span className="text-xs text-mute">Your vault authorizes exactly</span>
          <ShieldBadge />
        </div>
        {p.calls.map((c, i) => (
          <code key={i} className="text-[12.5px] leading-relaxed break-all whitespace-pre-wrap text-soft">
            {c}
          </code>
        ))}
      </div>
      {p.warnings.map((w, i) => (
        <WarnNote key={i}>{w}</WarnNote>
      ))}
      <ErrorNote error={act.error} />
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => act.setPreview(null)} disabled={act.busy}>
          Back
        </Button>
        <Button className="flex-1" busy={act.busy} onClick={() => void act.confirm()}>
          Sign with the vault
        </Button>
      </div>
    </div>
  );
}

function ListingModal({ listing, explorer, onClose, onDone }: { listing: MarketListing; explorer: string; onClose: () => void; onDone: () => void }) {
  const meta = useMeta(useTokenUri(listing.nft, listing.tokenId));
  const act = useMarketAction(onDone);
  const [newPrice, setNewPrice] = useState('');
  const [repricing, setRepricing] = useState(false);
  const title = meta?.name ?? `${listing.collection} #${listing.tokenId}`;
  return (
    <Modal title={act.preview ? act.preview.title : title} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {act.preview ? (
          <Review act={act} explorer={explorer} done={listing.mine ? 'Done.' : 'Bought.'} />
        ) : (
          <>
            <NftImage src={resolve(meta?.image)} alt={title} />
            <div className="flex items-end justify-between">
              <div className="flex flex-col">
                <span className="text-xs text-mute">Price</span>
                <span className="text-2xl font-semibold">
                  {listing.price} {listing.payCode}
                </span>
                {listing.usd !== null && <span className="text-xs text-mute">{usd(listing.usd)}</span>}
              </div>
              <a className="font-mono text-xs text-mute hover:underline" href={`${explorer}/contract/${listing.nft}`} target="_blank" rel="noreferrer">
                {short(listing.nft, 6, 6)}
              </a>
            </div>
            {meta?.attributes && meta.attributes.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {meta.attributes.slice(0, 6).map((a, i) => (
                  <div key={i} className="rounded-lg bg-bg px-3 py-2">
                    <div className="text-[10.5px] text-mute uppercase">{a.trait_type ?? 'Trait'}</div>
                    <div className="truncate text-[12.5px] font-medium">{String(a.value ?? '')}</div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-between text-[12.5px]">
              <span className="text-mute">Seller</span>
              <span className="font-mono text-soft">{listing.mine ? 'your vault' : short(listing.seller, 6, 6)}</span>
            </div>
            {listing.spam ? (
              <WarnNote>Likely a scam: {listing.spam} Do not buy it.</WarnNote>
            ) : (
              !listing.known && <WarnNote>STEQ does not know this collection. Check the contract address before you buy.</WarnNote>
            )}
            <ErrorNote error={act.error} />
            {listing.mine ? (
              repricing ? (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act.prepare({ action: 'setPrice', id: listing.id, price: newPrice });
                  }}
                >
                  <input aria-label="New price" className={inputClass} inputMode="decimal" placeholder={`New price in ${listing.payCode}`} value={newPrice} onChange={(e) => setNewPrice(e.target.value.replace(',', '.'))} />
                  <Button type="submit" busy={act.busy} disabled={!newPrice}>
                    Review
                  </Button>
                </form>
              ) : (
                <div className="flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={() => setRepricing(true)}>
                    Change price
                  </Button>
                  <Button variant="secondary" className="flex-1" busy={act.busy} onClick={() => void act.prepare({ action: 'cancel', id: listing.id })}>
                    Cancel listing
                  </Button>
                </div>
              )
            ) : (
              <Button busy={act.busy} onClick={() => void act.prepare({ action: 'buy', id: listing.id })}>
                Buy for {listing.price} {listing.payCode}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** List one NFT from the vault: price and payment token, then review and sign. */
export function SellForm({
  contract,
  tokenId,
  name,
  payTokens,
  explorer,
  onCancel,
  onDone,
}: {
  contract: string;
  tokenId: number;
  name: string;
  payTokens: { code: string }[];
  explorer: string;
  onCancel: () => void;
  onDone: () => void;
}) {
  const act = useMarketAction(onDone);
  const [price, setPrice] = useState('');
  const [code, setCode] = useState(payTokens[0]?.code ?? 'XLM');
  if (act.preview) return <Review act={act} explorer={explorer} done="Listed." />;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void act.prepare({ action: 'list', contract, tokenId, payCode: code, price, name });
      }}
    >
      <Field label="Price">
        <div className="flex gap-2">
          <input aria-label="Listing price" className={inputClass} inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value.replace(',', '.'))} />
          <select aria-label="Payment token" className={`${inputClass} w-28`} value={code} onChange={(e) => setCode(e.target.value)}>
            {payTokens.map((t) => (
              <option key={t.code} value={t.code}>
                {t.code}
              </option>
            ))}
          </select>
        </div>
      </Field>
      <p className="text-[12px] text-mute">No marketplace fee: when it sells, your vault receives the full price. Until then the NFT is held by the marketplace contract, and you can cancel any time.</p>
      <ErrorNote error={act.error} />
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="flex-1" busy={act.busy} disabled={!price}>
          Review
        </Button>
      </div>
    </form>
  );
}

function SellPanel({
  explorer,
  network,
  payTokens,
  myListings,
  onOpen,
  onDone,
}: {
  explorer: string;
  network: string;
  payTokens: { code: string; sac: string }[];
  myListings: MarketListing[];
  onOpen: (l: MarketListing) => void;
  onDone: () => void;
}) {
  const [list, setList] = useState<NftList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selling, setSelling] = useState<{ contract: string; tokenId: number; name: string } | null>(null);
  const load = () =>
    call<NftList>({ type: 'nfts' }).then(
      (l) => {
        setList(l);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  useEffect(() => {
    void load();
  }, [network]);
  const owned = useMemo(() => (list ? list.collections.filter((c) => !c.spam).flatMap((c) => c.tokens.map((t) => ({ contract: c.contract, name: c.name, tokenId: t.id }))) : []), [list]);

  return (
    <div className="flex flex-col gap-7">
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-xl font-semibold">Your listings</h2>
        <ListingGrid listings={myListings} onOpen={onOpen} empty="You have nothing listed." />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-xl font-semibold">NFTs in your vault</h2>
        <ErrorNote error={error} />
        {!list && !error && <p className="text-mute">Loading your NFTs…</p>}
        {list && owned.length === 0 && <p className="rounded-2xl border border-dashed border-line py-10 text-center text-[13px] text-mute">Your vault holds no NFTs. Mint a free STEQ Genesis from the NFTs tab.</p>}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {owned.map((o) => (
            <div key={`${o.contract}:${o.tokenId}`} className="flex flex-col gap-2 rounded-2xl border border-line bg-card p-2">
              <TokenArt contract={o.contract} tokenId={o.tokenId} alt={`${o.name} #${o.tokenId}`} />
              <span className="truncate px-1 text-[13px] font-semibold">
                {o.name} #{o.tokenId}
              </span>
              <Button variant="secondary" className="min-h-9 text-xs" onClick={() => setSelling(o)}>
                List for sale
              </Button>
            </div>
          ))}
        </div>
      </section>
      {selling && (
        <Modal title={`Sell ${selling.name} #${selling.tokenId}`} onClose={() => setSelling(null)}>
          <SellForm
            {...selling}
            payTokens={payTokens}
            explorer={explorer}
            onCancel={() => setSelling(null)}
            onDone={() => {
              setSelling(null);
              void load();
              onDone();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

/** Side panel entry: a short summary and a button to the full marketplace page. */
export function MarketTeaser({ onOpenFull }: { onOpenFull: () => void }) {
  return (
    <Card className="flex flex-col gap-2 p-4">
      <span className="text-[13.5px] font-semibold">NFT marketplace</span>
      <p className="text-[12.5px] text-soft">Buy and sell NFTs straight from your vault, signed with ML-DSA-87. No marketplace fees. Opens in the full page view.</p>
      <Button variant="secondary" onClick={onOpenFull}>
        Open the marketplace
      </Button>
    </Card>
  );
}
