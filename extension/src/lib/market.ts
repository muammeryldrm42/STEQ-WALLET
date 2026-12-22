// Price history for the token page, built from trades on the Stellar network
// itself: Horizon's trade aggregations (SDEX order books and classic liquidity
// pools), no third-party price API and no key. Prices are turned into USD with
// the token/USDC pair when it trades, otherwise through token/XLM x XLM/USDC.
// Results are cached for two minutes per pair and range.

const HORIZON: Record<string, string> = {
  mainnet: 'https://horizon.stellar.org',
  testnet: 'https://horizon-testnet.stellar.org',
};
const TTL_MS = 2 * 60_000;
const cache = new Map<string, { at: number; value: unknown }>();

export type Range = '24H' | '7D' | '30D';
export interface Point {
  t: number; // unix seconds
  price: number;
}
export interface AssetRef {
  code: string;
  issuer?: string; // absent for XLM
}
export interface Series {
  points: Point[];
  unit: 'USD' | 'XLM';
  /** which trades the series comes from, for the caption */
  source: string;
  high: number | null;
  low: number | null;
  change: number | null; // percent over the range
  trades: number;
  volumeUsd: number | null; // only for 24H
}

const RANGE: Record<Range, { resolution: number; span: number }> = {
  '24H': { resolution: 900_000, span: 86_400_000 },
  '7D': { resolution: 3_600_000, span: 7 * 86_400_000 },
  '30D': { resolution: 86_400_000, span: 30 * 86_400_000 },
};

interface Candle {
  timestamp: string;
  trade_count: string;
  base_volume: string;
  counter_volume: string;
  avg: string;
}

function assetParams(prefix: 'base' | 'counter', a: AssetRef) {
  if (!a.issuer) return `${prefix}_asset_type=native`;
  const type = a.code.length <= 4 ? 'credit_alphanum4' : 'credit_alphanum12';
  return `${prefix}_asset_type=${type}&${prefix}_asset_code=${encodeURIComponent(a.code)}&${prefix}_asset_issuer=${a.issuer}`;
}

async function candles(network: string, base: AssetRef, counter: AssetRef, range: Range): Promise<Candle[]> {
  const { resolution, span } = RANGE[range];
  // align to the resolution so the URL (and the cache key) is stable for a while
  const end = Math.ceil(Date.now() / resolution) * resolution;
  const url = `${HORIZON[network]}/trade_aggregations?${assetParams('base', base)}&${assetParams('counter', counter)}&resolution=${resolution}&start_time=${end - span}&end_time=${end}&limit=200&order=asc`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Candle[];
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json' } });
  } catch {
    throw new Error('Could not reach the Stellar network for price history. Try again in a minute.');
  }
  if (res.status === 429) throw new Error('Too many requests to the network. Try again in a minute.');
  if (!res.ok) throw new Error(`Price history request failed (${res.status})`);
  const body = (await res.json()) as { _embedded?: { records?: Candle[] } };
  const value = body._embedded?.records ?? [];
  cache.set(url, { at: Date.now(), value });
  return value;
}

// the weighted average of each bucket: a single odd trade at a bucket's close does not spike the line
const toPoints = (cs: Candle[]) => cs.map((c) => ({ t: Math.floor(Number(c.timestamp) / 1000), price: Number(c.avg) })).filter((p) => p.price > 0);

/** Price at time t from a series: the last close at or before t (or the first one). */
function at(series: Point[], t: number) {
  let v = series[0]?.price ?? 0;
  for (const p of series) {
    if (p.t > t) break;
    v = p.price;
  }
  return v;
}

/**
 * Price history of `asset` over `range`, in USD where possible.
 * `usdc` is the network's USDC (the USD reference); USDC itself is shown in XLM.
 */
export async function priceSeries(network: string, asset: AssetRef, usdc: AssetRef, range: Range): Promise<Series> {
  const XLM: AssetRef = { code: 'XLM' };
  let points: Point[] = [];
  let unit: 'USD' | 'XLM' = 'USD';
  let source = '';
  let trades = 0;
  let volumeUsd: number | null = null;

  if (asset.code === usdc.code && asset.issuer === usdc.issuer) {
    const cs = await candles(network, asset, XLM, range);
    points = toPoints(cs);
    unit = 'XLM';
    source = 'USDC/XLM trades';
    trades = cs.reduce((s, c) => s + Number(c.trade_count), 0);
  } else if (!asset.issuer) {
    const cs = await candles(network, XLM, usdc, range);
    points = toPoints(cs);
    source = 'XLM/USDC trades';
    trades = cs.reduce((s, c) => s + Number(c.trade_count), 0);
    if (range === '24H') volumeUsd = cs.reduce((s, c) => s + Number(c.counter_volume), 0);
  } else {
    const [direct, viaXlm, xlmUsd] = await Promise.all([candles(network, asset, usdc, range), candles(network, asset, XLM, range), candles(network, XLM, usdc, range)]);
    const directTrades = direct.reduce((s, c) => s + Number(c.trade_count), 0);
    const xlmTrades = viaXlm.reduce((s, c) => s + Number(c.trade_count), 0);
    trades = directTrades + xlmTrades;
    const xlmSeries = toPoints(xlmUsd);
    // use the pair with more trades; through XLM the price is token/XLM x XLM/USD at that time
    if (directTrades >= xlmTrades && direct.length) {
      points = toPoints(direct);
      source = `${asset.code}/USDC trades`;
    } else if (viaXlm.length && xlmSeries.length) {
      points = toPoints(viaXlm).map((p) => ({ t: p.t, price: p.price * at(xlmSeries, p.t) }));
      source = `${asset.code}/XLM trades, valued with XLM/USDC`;
    }
    if (range === '24H' && xlmSeries.length) {
      const xlmNow = xlmSeries[xlmSeries.length - 1].price;
      volumeUsd = direct.reduce((s, c) => s + Number(c.counter_volume), 0) + viaXlm.reduce((s, c) => s + Number(c.counter_volume), 0) * xlmNow;
    }
  }

  const prices = points.map((p) => p.price);
  return {
    points,
    unit,
    source,
    high: prices.length ? Math.max(...prices) : null,
    low: prices.length ? Math.min(...prices) : null,
    change: points.length > 1 ? ((points[points.length - 1].price - points[0].price) / points[0].price) * 100 : null,
    trades,
    volumeUsd,
  };
}

const SPOT_TTL_MS = 10 * 60_000;
const spotCache = new Map<string, { at: number; usd: number | null }>();

/**
 * Last-day USD price of a classic asset from Horizon trades, for tokens the Reflector
 * oracle does not carry. Uses the token/USDC pair if it traded in the last 24 hours,
 * otherwise token/XLM x `xlmUsd`. null when nothing traded. Cached for ten minutes.
 */
export async function spotUsd(network: string, asset: AssetRef, usdc: AssetRef, xlmUsd: number | null): Promise<number | null> {
  if (network !== 'mainnet' || !asset.issuer) return null;
  const key = `${asset.code}-${asset.issuer}`;
  const hit = spotCache.get(key);
  if (hit && Date.now() - hit.at < SPOT_TTL_MS) return hit.usd;
  const last = (cs: Candle[]) => {
    const ps = toPoints(cs);
    return ps.length ? ps[ps.length - 1].price : null;
  };
  let value: number | null = null;
  try {
    const direct = await candles(network, asset, usdc, '24H');
    value = last(direct);
    if (value === null && xlmUsd !== null) {
      const viaXlm = last(await candles(network, asset, { code: 'XLM' }, '24H'));
      value = viaXlm === null ? null : viaXlm * xlmUsd;
    }
  } catch {
    return null; // a network hiccup: try again next time, do not cache
  }
  spotCache.set(key, { at: Date.now(), usd: value });
  return value;
}

/** Every balance line of a classic account, from Horizon (the RPC cannot list an account's trustlines). */
export async function accountBalances(network: string, address: string): Promise<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[]> {
  const res = await fetch(`${HORIZON[network]}/accounts/${address}`, { headers: { accept: 'application/json' } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`could not read the courier's other assets (${res.status})`);
  return ((await res.json()) as { balances?: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[] }).balances ?? [];
}

/** A payment as Horizon tells it, with the memo of its transaction. */
export interface PaymentRecord {
  type: string;
  from?: string;
  to?: string;
  to_muxed_id?: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  transaction?: { memo_type?: string; memo?: string };
}

/** The latest payments of an address, to see whether the people who pay it add a memo. Throws when Horizon does not answer in time. */
export async function recentPayments(network: string, address: string): Promise<PaymentRecord[]> {
  const res = await fetch(`${HORIZON[network]}/accounts/${address}/payments?order=desc&limit=50&join=transactions`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Horizon answered ${res.status}`);
  return ((await res.json()) as { _embedded?: { records?: PaymentRecord[] } })._embedded?.records ?? [];
}

/** Whether a transaction went through, from Horizon, which keeps them far longer than the RPC nodes do. */
export async function wentThrough(network: string, hash: string): Promise<boolean> {
  const res = await fetch(`${HORIZON[network]}/transactions/${hash}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`Horizon answered ${res.status}, so it is not known yet whether the payment went through`);
  return ((await res.json()) as { successful?: boolean }).successful === true;
}
