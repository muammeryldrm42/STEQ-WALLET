// Network configuration and transaction helpers shared by scripts and extension.
import { rpc, Networks, TransactionBuilder, BASE_FEE } from '@stellar/stellar-sdk';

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
    rpc: ['https://mainnet.sorobanrpc.com', 'https://soroban-rpc.mainnet.stellar.gateway.fm'],
    friendbot: null,
    explorer: 'https://stellar.expert/explorer/public',
  },
};

export function networkConfig(name) {
  const cfg = NETWORKS[name];
  if (!cfg) throw new Error(`unknown network "${name}", use testnet or mainnet`);
  return cfg;
}

/** Returns an rpc.Server for the first endpoint that answers, honouring STELLAR_RPC_URL. */
export async function connect(name, override) {
  const cfg = networkConfig(name);
  const urls = override ? [override, ...cfg.rpc] : cfg.rpc;
  for (const url of urls) {
    try {
      const server = new rpc.Server(url);
      const health = await server.getHealth();
      if (health.status === 'healthy') return { server, url, cfg };
    } catch {
      // try the next endpoint
    }
  }
  throw new Error(`no ${name} RPC endpoint answered (${urls.join(', ')})`);
}

/** Starts a transaction from `account` with a generous fee ceiling and 5 minute timeout. */
export function newTx(account, cfg) {
  return new TransactionBuilder(account, { fee: (Number(BASE_FEE) * 100).toString(), networkPassphrase: cfg.passphrase }).setTimeout(300);
}

/**
 * Sends a signed transaction and waits for the result.
 * @returns {Promise<{hash: string, result: any}>}
 */
export async function sendAndWait(server, tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
    throw new Error(`send failed (${sent.status}): ${sent.errorResult?.toXDR('base64') ?? ''}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (result.status !== 'SUCCESS') {
    throw new Error(`transaction ${sent.hash} ${result.status}`);
  }
  return { hash: sent.hash, result };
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
