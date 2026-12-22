// Network configuration and transaction helpers shared by scripts and extension.
import { Account, Keypair, rpc, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { bytesToHex } from '@noble/hashes/utils.js';
import { INCLUSION_FEE_STROOPS } from './fees.mjs';

export const NETWORKS = {
  testnet: {
    name: 'testnet',
    passphrase: Networks.TESTNET,
    rpc: ['https://soroban-testnet.stellar.org', 'https://soroban-rpc.testnet.stellar.gateway.fm'],
    friendbot: 'https://friendbot.stellar.org',
    explorer: 'https://stellar.expert/explorer/testnet',
  },
  mainnet: {
    name: 'mainnet',
    passphrase: Networks.PUBLIC,
    // Public mainnet RPCs (no key). The first healthy one is primary, the rest are fallbacks.
    rpc: [
      'https://mainnet.sorobanrpc.com',
      'https://rpc.lightsail.network',
      'https://soroban-rpc.mainnet.stellar.gateway.fm',
      'https://rpc.ankr.com/stellar_soroban',
      // these two answer everything but searches through many ledgers of events, so they come last
      'https://soroban-rpc.creit.tech',
      'https://stellar.api.onfinality.io/public',
    ],
    friendbot: null,
    explorer: 'https://stellar.expert/explorer/public',
  },
};

export function networkConfig(name) {
  const cfg = NETWORKS[name];
  if (!cfg) throw new Error(`unknown network "${name}", use testnet or mainnet`);
  return cfg;
}

const RETRY_STATUS = new Set([429, 502, 503, 504]);
const MAX_PARALLEL = 4;
/** What a page on the screen may have open at once. */
const READ_PARALLEL = 6;
/** Most answers take 0.2 seconds; when a node lets a page wait longer than this, a second node is asked as well. */
const SECOND_MS = 600;
/** Questions that change nothing, so asking them twice does no harm. */
const READS = new Set(['getLedgerEntries', 'simulateTransaction']);
/** A node that failed is not asked as the second one for this long. */
const REST_MS = 60_000;
/** A node that takes a request and never answers must not hold up the wallet: after this long the next one is asked. */
const ANSWER_MS = 20_000;
const HEALTH_MS = 5_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function statusOf(e) {
  return e?.response?.status ?? e?.status ?? (/status code (\d{3})/.exec(String(e?.message))?.[1] | 0);
}

/**
 * Wraps rpc.Server so a busy public endpoint does not break the wallet:
 * at most `maxParallel` requests run at once, and a 429 or 5xx answer (or a
 * dropped connection) is retried with backoff, moving to the next endpoint.
 * Contract errors and other 4xx answers are passed through untouched.
 *
 * With `secondMs` (pages only, never what gets signed or sent) a read that takes longer than that goes to a second
 * node too, and the first good answer counts. `ledgers` is shared by all wrappers of a network: an answer from
 * before this wallet's last transaction, or from a second node that is behind, is not taken.
 */
export function resilient(servers, maxParallel = MAX_PARALLEL, { secondMs = 0, ledgers = { newest: 0, ours: 0 } } = {}) {
  let active = 0;
  const queue = [];
  const acquire = () => (active < maxParallel ? (active++, Promise.resolve()) : new Promise((r) => queue.push(r)));
  const release = () => {
    const next = queue.shift();
    if (next) next();
    else active--;
  };
  let current = 0;
  const failedAt = servers.map(() => 0);
  const ask = async (idx, prop, args) => {
    try {
      const res = await servers[idx][prop](...args);
      ledgers.newest = Math.max(ledgers.newest, Number(res?.latestLedger ?? 0) || 0);
      if (prop === 'pollTransaction' && res?.status === 'SUCCESS') ledgers.ours = Math.max(ledgers.ours, Number(res.ledger) || 0);
      return res;
    } catch (e) {
      failedAt[idx] = Date.now();
      throw e;
    }
  };
  const upTo = (res, ledger) => {
    if (Number(res?.latestLedger ?? ledger) < ledger) throw new BehindError();
    return res;
  };
  /** Asks one node, and a second one when the first is slow. Whoever was faster is asked first from then on. */
  const askQuickly = async (idx, prop, args) => {
    const first = ask(idx, prop, args).then((res) => upTo(res, ledgers.ours));
    const slow = await Promise.race([first.then(() => false, () => false), sleep(secondMs).then(() => true)]);
    if (!slow) return first;
    const others = servers.map((_, i) => (idx + 1 + i) % servers.length).filter((i) => i !== idx && Date.now() - failedAt[i] > REST_MS);
    if (!others.length) return first;
    const second = ask(others[0], prop, args).then((res) => {
      upTo(res, Math.max(ledgers.ours, ledgers.newest - 1));
      if (current === idx) current = others[0];
      return res;
    });
    // when neither can answer, the first one's reason decides what happens next
    return Promise.any([first, second]).catch(() => first);
  };
  /**
   * One ledger entry, or null when it does not exist. The SDK's own getAccount and getTrustline report
   * every failure (a busy node included) as "not found", so the wallet reads the entry itself: a failure
   * is retried like any other call, and only an empty answer means "missing". A node that lags behind can
   * miss an entry made seconds ago, so a second node is asked before saying so.
   */
  const readEntry = async (key) => {
    const { entries } = await proxy.getLedgerEntries(key);
    if (entries?.length) return entries[0].val.value;
    if (servers.length < 2) return null;
    const other = servers[(current + 1) % servers.length];
    const again = await other.getLedgerEntries(key).catch(() => null);
    return again?.entries?.length ? again.entries[0].val.value : null;
  };
  const reads = {
    async getAccountEntry(address) {
      const entry = await readEntry(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() })));
      if (!entry) throw new MissingEntryError(`Account not found: ${address}`);
      return entry;
    },
    async getAccount(address) {
      return new Account(address, (await reads.getAccountEntry(address)).seqNum.toString());
    },
    async getTrustline(account, asset) {
      const entry = await readEntry(xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(account).xdrAccountId(), asset: asset.toTrustLineXdrObject() })));
      if (!entry) throw new MissingEntryError(`Trustline for ${asset.getCode()}:${asset.getIssuer()} not found for ${account}`);
      return entry;
    },
  };
  const proxy = new Proxy(servers[0], {
    get(target, prop) {
      if (Object.hasOwn(reads, prop)) return reads[prop];
      const value = target[prop];
      if (typeof value !== 'function' || prop === 'constructor') return value;
      return async (...args) => {
        await acquire();
        try {
          for (let attempt = 0; ; attempt++) {
            const idx = current;
            try {
              return await (secondMs && READS.has(prop) && attempt < 3 ? askQuickly(idx, prop, args) : ask(idx, prop, args));
            } catch (e) {
              const status = statusOf(e);
              // "undefined or null to object" is how the SDK stumbles over an empty answer
              const network = e instanceof BehindError || (!status && /network|timeout|ECONN|fetch failed|socket|undefined or null to object/i.test(String(e?.message ?? e)));
              // The SDK throws a node's JSON-RPC error as a plain { code, message } object. Codes -32603
              // and -32000 to -32099 are the node's own trouble: ask another node, at most twice.
              const node = !status && isNodeError(e) && attempt < 2;
              if (!(RETRY_STATUS.has(status) || network || node) || attempt >= 4) throw e instanceof Error ? e : new Error(errorText(e));
              if (servers.length > 1 && current === idx) current = (idx + 1) % servers.length;
              await sleep(400 * 2 ** attempt + Math.random() * 200);
            }
          }
        } finally {
          release();
        }
      };
    },
  });
  return proxy;
}

/** A node's answer from before something this wallet already did. */
class BehindError extends Error {
  constructor() {
    super('the network node is behind, try again in a moment');
  }
}

/** An account or trustline that is not on the ledger, as opposed to one that could not be read. */
class MissingEntryError extends Error {}
export const isMissing = (e) => e instanceof MissingEntryError;

function isNodeError(e) {
  const code = Number(e?.code);
  // some nodes keep a day of events, others a week: "not in my range" is also only this node's answer
  return !(e instanceof Error) && (code === -32603 || (code <= -32000 && code >= -32099) || /within the ledger range/.test(String(e?.message)));
}

/** Readable text for anything thrown, including the plain objects JSON-RPC errors arrive as. */
export function errorText(e) {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  const m = e?.message ?? e?.error?.message;
  return m ? `the Stellar network node answered with an error: ${String(m)}` : 'the Stellar network node answered with an error, try again';
}

const cache = new Map();
const CACHE_MS = 10 * 60_000;
const connecting = new Map();

/**
 * Returns an rpc.Server for the network, honouring STELLAR_RPC_URL. The first
 * healthy endpoint becomes primary and the others are fallbacks. The result is
 * cached for 10 minutes, so handlers do not pay a health check each time, and
 * handlers that start together share one round of checks.
 */
export async function connect(name, override) {
  const cfg = networkConfig(name);
  const urls = override ? [override, ...cfg.rpc] : cfg.rpc;
  const key = urls.join(' ');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (!connecting.has(key)) connecting.set(key, firstHealthy(name, cfg, urls, key).finally(() => connecting.delete(key)));
  return connecting.get(key);
}

async function firstHealthy(name, cfg, urls, key) {
  // Health-check all endpoints at once. A busy endpoint (429) still counts as
  // reachable: it goes to the back of the list instead of failing the wallet.
  const checks = await Promise.all(
    urls.map(async (url) => {
      const server = new rpc.Server(url, { timeout: ANSWER_MS });
      try {
        const health = await new rpc.Server(url, { timeout: HEALTH_MS }).getHealth();
        return { url, server, rank: health.status === 'healthy' ? 0 : 2 };
      } catch (e) {
        return { url, server, rank: RETRY_STATUS.has(statusOf(e)) ? 1 : 3 };
      }
    }),
  );
  const usable = checks.filter((c) => c.rank < 3).sort((a, b) => a.rank - b.rank);
  if (usable.length) {
    const nodes = usable.map((c) => c.server);
    // searches through many ledgers of events are slow: they get their own line, so nothing else waits for them
    // and so do the pages, which may ask a second node when one is slow. What is signed and sent goes through `server`
    const ledgers = { newest: 0, ours: 0 };
    const value = { server: resilient(nodes, MAX_PARALLEL, { ledgers }), scanner: resilient(nodes, 2), reader: resilient(nodes, READ_PARALLEL, { secondMs: SECOND_MS, ledgers }), url: usable[0].url, cfg };
    cache.set(key, { at: Date.now(), value });
    return value;
  }
  throw new Error(`no ${name} RPC endpoint answered (${urls.join(', ')})`);
}

/** Starts a transaction from `account` with a generous fee ceiling and 5 minute timeout. */
export function newTx(account, cfg) {
  return new TransactionBuilder(account, { fee: INCLUSION_FEE_STROOPS.toString(), networkPassphrase: cfg.passphrase }).setTimeout(300);
}

/**
 * Sends a signed transaction and waits for the result.
 * @returns {Promise<{hash: string, result: any, feeCharged: bigint | null}>}
 */
export async function sendAndWait(server, tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    // the one rejection a user can fix themselves: the fee payer is out of XLM
    let code = '';
    try {
      // older SDKs expose result() and switch(); newer ones plain fields ({ type })
      const outer = typeof sent.errorResult?.result === 'function' ? sent.errorResult.result() : sent.errorResult?.result;
      const res = outer?.innerResultPair?.result?.result ?? outer; // a fee bump carries the reason inside
      code = String((typeof res?.switch === 'function' ? res.switch().name : res?.type) ?? '');
    } catch {
      code = '';
    }
    // A node that went silent may have passed the transaction on before the next one was asked. Its sequence number
    // is then used up, which looks like a refusal: only the ledger knows.
    if (code === 'txBadSeq' || code === 'tx_bad_seq') {
      const hash = bytesToHex(Uint8Array.from(tx.hash()));
      for (let i = 0; i < 3; i++) {
        if (i) await sleep(1000);
        const known = await server.getTransaction(hash).catch(() => null);
        if (known && known.status !== 'NOT_FOUND') return settled(server, hash);
      }
    }
    if (code === 'txInsufficientBalance' || code === 'tx_insufficient_balance') throw new Error('the courier (your fee payer) does not have enough XLM for this network fee; send a little XLM to the courier and try again');
    throw new Error(`send failed (${sent.status}${code ? `, ${code}` : ''}): ${sent.errorResult?.toXDR('base64') ?? ''}`);
  }
  return settled(server, sent.hash);
}

/** Waits until a sent transaction is in a ledger. */
async function settled(server, hash) {
  const result = await server.pollTransaction(hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (result.status !== 'SUCCESS') {
    throw new Error(`transaction ${hash} ${result.status}`);
  }
  let feeCharged = null;
  try {
    const x = result.resultXdr;
    // older SDK builds expose an accessor, newer ones a plain field
    const raw = typeof x.feeCharged === 'function' ? x.feeCharged() : x.feeCharged;
    feeCharged = BigInt(raw.toString());
    rememberFee(hash, feeCharged);
  } catch {
    /* older RPC answers without the result: fee stays unknown */
  }
  return { hash, result, feeCharged };
}

// What the network actually charged for recent transactions (stroops), by hash.
const charged = new Map();
export function rememberFee(hash, fee) {
  charged.set(hash, fee);
  if (charged.size > 200) charged.delete(charged.keys().next().value);
}
/** The fee the network charged for a transaction sent in this session, or null. */
export function chargedFee(hash) {
  return charged.get(hash) ?? null;
}

/** Gives a testnet account 10,000 XLM. Returns false when it has that much already, which friendbot refuses. */
export async function friendbot(cfg, address) {
  if (!cfg.friendbot) throw new Error('friendbot is testnet only');
  const res = await fetch(`${cfg.friendbot}?addr=${address}`);
  if (!res.ok && res.status !== 400) throw new Error(`friendbot ${res.status}`);
  return res.ok;
}

/** Waits until `address` exists on chain, printing a hint while it waits. */
export async function waitForAccount(server, address, hint) {
  let printed = false;
  for (;;) {
    try {
      return await server.getAccount(address);
    } catch {
      if (!printed && hint) {
        console.log(hint);
        printed = true;
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
