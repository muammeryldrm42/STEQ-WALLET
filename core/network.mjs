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
 * node too, and the first good answer counts. `ledgers` is shared by all wrappers of a network: a read from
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
      if (prop === 'getTransaction' && ['SUCCESS', 'FAILED'].includes(res?.status)) ledgers.ours = Math.max(ledgers.ours, Number(res.ledger) || 0);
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
    /**
     * The number of the newest ledger. The RPC method of this name sends the whole ledger along, up to 3 MB on
     * mainnet, and every signature and every transaction needs the number. A node's health report has it in 200 bytes.
     */
    async getLatestLedger() {
      return { sequence: Number((await proxy.getHealth()).latestLedger) };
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
              const res = await (secondMs && READS.has(prop) && attempt < 3 ? askQuickly(idx, prop, args) : ask(idx, prop, args));
              // a copy of the node that is a ledger behind would show the balance from before a payment, or hand out
              // a sequence number that is used up: another one is asked, and only when all of them are behind it counts
              return READS.has(prop) && attempt < 3 ? upTo(res, ledgers.ours) : res;
            } catch (e) {
              const status = statusOf(e);
              // "Failed to fetch" is a dropped connection in Chrome's words, "fetch failed" in Node's;
              // "undefined or null to object" is how the SDK stumbles over an empty answer
              const network = e instanceof BehindError || (!status && /network|timeout|ECONN|failed to fetch|fetch failed|socket|undefined or null to object/i.test(String(e?.message ?? e)));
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

/** A transaction with a last ledger is taken within this many ledgers (about a minute) or never, so its outcome is always known. */
export const TX_LEDGERS = 12;

/** Starts a transaction from `account` with a generous fee ceiling and 5 minute timeout; it can not be taken after ledger `last`. */
export function newTx(account, cfg, last) {
  const tx = new TransactionBuilder(account, { fee: INCLUSION_FEE_STROOPS.toString(), networkPassphrase: cfg.passphrase }).setTimeout(300);
  return last ? tx.setLedgerbounds(0, last) : tx;
}

/** The network did not take a transaction in time: nothing happened, and it never will. */
export class NotTakenError extends Error {}
/** Nobody answers, so it is not known yet what became of a transaction. It must not be sent again until it is. */
export class UndecidedError extends Error {}

/**
 * What the ledger says about a transaction that was sent: SUCCESS or FAILED (with its `result`), NEVER once its last
 * ledger has passed on the very node that has not seen it, FORGOTTEN when that was too long ago for the node to tell,
 * and OPEN while it can still go through.
 * @param {{hash: string, last?: number, until?: number}} sent its last ledger, or else the time in seconds it runs out
 */
export async function lookUp(server, { hash, last, until }) {
  const r = await server.getTransaction(hash);
  if (r.status === 'SUCCESS' || r.status === 'FAILED') return { status: r.status, result: r };
  const [now, oldest, end, start] = last
    ? [r.latestLedger, r.oldestLedger, last, last - TX_LEDGERS]
    : [r.latestLedgerCloseTime, r.oldestLedgerCloseTime, until, until - 300];
  if (!(Number(now) > end)) return { status: 'OPEN' };
  return { status: Number(oldest) > start ? 'FORGOTTEN' : 'NEVER' };
}

/** Waits until the ledger has decided (see lookUp). `again` runs between two looks, `patience` is for nodes that do not answer. */
export async function decided(server, sent, { again, every = 1000, patience = 120_000 } = {}) {
  const giveUp = Date.now() + patience;
  for (;;) {
    const said = await lookUp(server, sent).catch(() => null);
    if (said && said.status !== 'OPEN') return said;
    if (Date.now() > giveUp) throw new UndecidedError('the network does not answer, so it is not known yet whether this went through. Do not send it again until it is');
    await sleep(every);
    await again?.();
  }
}

/** The fee the network took, from a transaction's result, or null when the node left it out. */
export function feeOf(result) {
  try {
    const x = result.resultXdr;
    // older SDK builds expose an accessor, newer ones a plain field
    return BigInt((typeof x.feeCharged === 'function' ? x.feeCharged() : x.feeCharged).toString());
  } catch {
    return null;
  }
}

/** Why a node refused a transaction outright, as a code like txBadSeq. A fee bump carries the reason inside. */
function refusalCode({ errorResult }) {
  const outer = errorResult?.result;
  return outer?.innerResultPair?.result?.result?.type ?? outer?.type ?? '';
}

/** Throws when the network refused a transaction outright: nothing ran, and no fee was taken. */
async function checkRefusal(server, answer, { hash, last }) {
  const code = refusalCode(answer);
  // A node that went silent may have passed the transaction on before the next one was asked. Its sequence number
  // is then used up, which looks like a refusal: only the ledger knows.
  if (code === 'txBadSeq') {
    for (let i = 0; i < 3; i++) {
      if (i) await sleep(1000);
      const known = await server.getTransaction(hash).catch(() => null);
      if (known && known.status !== 'NOT_FOUND') return;
    }
  }
  if (code === 'txTooLate') {
    const now = last ? Number((await server.getLatestLedger()).sequence) : 0;
    if (now >= last) throw new NotTakenError(NOT_TAKEN);
    throw new Error("the network refused this as too late: the clock of your computer seems to be behind. Set it right and try again. Nothing was sent");
  }
  if (code === 'txInsufficientBalance') throw new Error('the courier (your fee payer) does not have enough XLM for this network fee; send a little XLM to the courier and try again');
  throw new Error(`send failed (${answer.status}${code ? `, ${code}` : ''}): ${answer.errorResult?.toXDR('base64') ?? ''}`);
}
/**
 * A busy network can drop a transaction it has already taken. So the same one is handed over again every few looks,
 * until the ledger has decided. It keeps its hash and its sequence number, so it can never run twice, and what the
 * node says to it does not matter any more: only the ledger's answer counts, so nobody waits for it either.
 */
export function offerAgain(server, tx, looks) {
  if (looks % 5 === 0) void server.sendTransaction(tx).catch(() => null);
}

const NOT_TAKEN = 'the network did not take this in time, so nothing was sent and no fee was paid. You can try again';

/**
 * Sends a signed transaction and waits until the ledger has decided: it returns when it went through and throws when
 * it did not. Only an UndecidedError leaves that open.
 * @param {{last?: number, onSend?: (sent: {hash: string, last?: number}) => unknown}} options `last` is its last ledger;
 *   `onSend` hears of the transaction before it leaves, so that lookUp can answer for it later.
 * @returns {Promise<{hash: string, result: any, feeCharged: bigint | null}>}
 */
export async function sendAndWait(server, tx, { last, onSend } = {}) {
  const sent = { hash: bytesToHex(Uint8Array.from(tx.hash())), last, until: Number(tx.timeBounds?.maxTime ?? tx.innerTransaction?.timeBounds?.maxTime) || undefined };
  await onSend?.({ hash: sent.hash, last });
  let taken = false;
  let looks = 0;
  const send = async () => {
    if (taken) return offerAgain(server, tx, ++looks);
    // no answer: a node may have passed it on all the same, which the ledger will tell
    const answer = await server.sendTransaction(tx).catch(() => null);
    if (answer?.status === 'ERROR') await checkRefusal(server, answer, sent);
    taken = ['PENDING', 'DUPLICATE', 'ERROR'].includes(answer?.status); // otherwise it is offered again
  };
  await send();
  const { status, result } = await decided(server, sent, { again: send });
  if (status === 'FAILED') throw new Error(`transaction ${sent.hash} FAILED: nothing was moved, only the network fee was paid`);
  if (status !== 'SUCCESS') throw new NotTakenError(NOT_TAKEN);
  const feeCharged = feeOf(result);
  if (feeCharged !== null) rememberFee(sent.hash, feeCharged);
  return { hash: sent.hash, result, feeCharged };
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
