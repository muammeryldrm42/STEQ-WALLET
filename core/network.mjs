// Network configuration and transaction helpers shared by scripts and extension.
import { rpc, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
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
      'https://stellar.api.onfinality.io/public',
      'https://soroban-rpc.mainnet.stellar.gateway.fm',
      'https://soroban-rpc.creit.tech',
      'https://rpc.ankr.com/stellar_soroban',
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function statusOf(e) {
  return e?.response?.status ?? e?.status ?? (/status code (\d{3})/.exec(String(e?.message))?.[1] | 0);
}

/**
 * Wraps rpc.Server so a busy public endpoint does not break the wallet:
 * at most MAX_PARALLEL requests run at once, and a 429 or 5xx answer (or a
 * dropped connection) is retried with backoff, moving to the next endpoint.
 * Contract errors and other 4xx answers are passed through untouched.
 */
function resilient(servers) {
  let active = 0;
  const queue = [];
  const acquire = () => (active < MAX_PARALLEL ? (active++, Promise.resolve()) : new Promise((r) => queue.push(r)));
  const release = () => {
    const next = queue.shift();
    if (next) next();
    else active--;
  };
  let current = 0;
  return new Proxy(servers[0], {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function' || prop === 'constructor') return value;
      return async (...args) => {
        await acquire();
        try {
          for (let attempt = 0; ; attempt++) {
            const idx = current;
            const server = servers[idx];
            try {
              return await server[prop](...args);
            } catch (e) {
              const status = statusOf(e);
              const network = !status && /network|timeout|ECONN|fetch failed|socket/i.test(String(e?.message ?? e));
              if (!(RETRY_STATUS.has(status) || network) || attempt >= 4) throw e;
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
}

const cache = new Map();
const CACHE_MS = 10 * 60_000;

/**
 * Returns an rpc.Server for the network, honouring STELLAR_RPC_URL. The first
 * healthy endpoint becomes primary and the others are fallbacks. The result is
 * cached for 10 minutes, so handlers do not pay a health check each time.
 */
export async function connect(name, override) {
  const cfg = networkConfig(name);
  const urls = override ? [override, ...cfg.rpc] : cfg.rpc;
  const key = urls.join(' ');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  // Health-check all endpoints at once. A busy endpoint (429) still counts as
  // reachable: it goes to the back of the list instead of failing the wallet.
  const checks = await Promise.all(
    urls.map(async (url) => {
      const server = new rpc.Server(url);
      try {
        const health = await server.getHealth();
        return { url, server, rank: health.status === 'healthy' ? 0 : 2 };
      } catch (e) {
        return { url, server, rank: RETRY_STATUS.has(statusOf(e)) ? 1 : 3 };
      }
    }),
  );
  const usable = checks.filter((c) => c.rank < 3).sort((a, b) => a.rank - b.rank);
  if (usable.length) {
    const value = { server: resilient(usable.map((c) => c.server)), url: usable[0].url, cfg };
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
      const res = typeof sent.errorResult?.result === 'function' ? sent.errorResult.result() : sent.errorResult?.result;
      code = String((typeof res?.switch === 'function' ? res.switch().name : res?.type) ?? '');
    } catch {
      code = '';
    }
    if (code === 'txInsufficientBalance' || code === 'tx_insufficient_balance') throw new Error('the courier (your fee payer) does not have enough XLM for this network fee; send a little XLM to the courier and try again');
    throw new Error(`send failed (${sent.status}${code ? `, ${code}` : ''}): ${sent.errorResult?.toXDR('base64') ?? ''}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (result.status !== 'SUCCESS') {
    throw new Error(`transaction ${sent.hash} ${result.status}`);
  }
  let feeCharged = null;
  try {
    const x = result.resultXdr;
    // older SDK builds expose an accessor, newer ones a plain field
    const raw = typeof x.feeCharged === 'function' ? x.feeCharged() : x.feeCharged;
    feeCharged = BigInt(raw.toString());
    rememberFee(sent.hash, feeCharged);
  } catch {
    /* older RPC answers without the result: fee stays unknown */
  }
  return { hash: sent.hash, result, feeCharged };
}

// What the network actually charged for recent transactions (stroops), by hash.
const charged = new Map();
function rememberFee(hash, fee) {
  charged.set(hash, fee);
  if (charged.size > 200) charged.delete(charged.keys().next().value);
}
/** The fee the network charged for a transaction sent in this session, or null. */
export function chargedFee(hash) {
  return charged.get(hash) ?? null;
}

/** Funds a testnet account with friendbot. No-op error if already funded. */
export async function friendbot(cfg, address) {
  if (!cfg.friendbot) throw new Error('friendbot is testnet only');
  const res = await fetch(`${cfg.friendbot}?addr=${address}`);
  if (!res.ok && res.status !== 400) throw new Error(`friendbot ${res.status}`);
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
