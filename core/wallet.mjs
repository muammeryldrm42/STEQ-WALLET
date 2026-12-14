// Wallet operations against a Stellar RPC server. Pure functions: no storage,
// no browser APIs. The extension's background worker and the scripts both use them.
import {
  Account,
  Address,
  Asset,
  Keypair,
  Operation,
  StrKey,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { newTx, sendAndWait } from './network.mjs';
import { signVaultEntries, decodeInvocation, SIGNATURE_TTL_LEDGERS } from './steq-core.mjs';

/** XLM kept on the courier: base reserve, a trustline reserve, fees, and enough to fund a new courier on rotation. */
export const COURIER_KEEP_XLM = 4;

const USDC_ISSUER = {
  mainnet: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  testnet: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
};

/** Tokens the wallet shows. `sac` is the Stellar Asset Contract address. */
export function knownAssets(cfg) {
  const xlm = Asset.native();
  const usdc = new Asset('USDC', USDC_ISSUER[cfg.name]);
  return [
    { code: 'XLM', name: 'Stellar Lumens', decimals: 7, asset: xlm, sac: xlm.contractId(cfg.passphrase) },
    { code: 'USDC', name: 'USD Coin', decimals: 7, asset: usdc, sac: usdc.contractId(cfg.passphrase) },
  ];
}

/** Integer token units -> decimal string. */
export function formatUnits(units, decimals = 7) {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
}

/** Decimal string -> integer token units. Rejects more decimals than the token has. */
export function parseUnits(text, decimals = 7) {
  const s = String(text).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('enter a positive number');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error(`at most ${decimals} decimals`);
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  if (units <= 0n) throw new Error('amount must be greater than zero');
  return units;
}

// Simulation needs a source account but never charges it. When the courier
// does not exist yet we simulate from a fixed, unfunded placeholder key.
const SIM_SOURCE = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(7)).publicKey();

async function simulateCall(server, cfg, contract, fn, args, source = SIM_SOURCE) {
  const tx = newTx(new Account(source, '0'), cfg)
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
    .build();
  return server.simulateTransaction(tx);
}

/** Reads a contract value without a transaction. Returns undefined on error. */
async function readCall(server, cfg, contract, fn, args = []) {
  const sim = await simulateCall(server, cfg, contract, fn, args);
  if (!sim.result) return undefined;
  return scValToNative(sim.result.retval);
}

/** Token balance of any address (G or C), in integer units. */
export async function tokenBalance(server, cfg, sac, holder) {
  const v = await readCall(server, cfg, sac, 'balance', [Address.fromString(holder).toScVal()]);
  return v === undefined ? 0n : BigInt(v);
}

/** Balances of all known assets for `holder`. */
export async function balances(server, cfg, holder) {
  const assets = knownAssets(cfg);
  const amounts = await Promise.all(assets.map((a) => tokenBalance(server, cfg, a.sac, holder)));
  return assets.map((a, i) => ({ code: a.code, name: a.name, decimals: a.decimals, sac: a.sac, units: amounts[i] }));
}

/** Native XLM of a classic account, or null if the account does not exist yet. */
export async function accountXlm(server, cfg, address) {
  try {
    await server.getAccount(address);
  } catch {
    return null;
  }
  return tokenBalance(server, cfg, Asset.native().contractId(cfg.passphrase), address);
}

/** The vault address for a public key, as the factory computes it. */
export async function vaultAddressOf(server, cfg, factory, publicKey) {
  return readCall(server, cfg, factory, 'address_of', [nativeToScVal(publicKey, { type: 'bytes' })]);
}

/** True when a vault contract is live at `vault`. */
export async function vaultExists(server, cfg, vault) {
  const v = await readCall(server, cfg, vault, 'version');
  return v !== undefined;
}

async function courierSubmit(server, cfg, courier, op, { classic = false } = {}) {
  const account = await server.getAccount(courier.publicKey());
  const tx = newTx(account, cfg).addOperation(op).build();
  // Soroban operations need simulation for footprint and resource fees;
  // classic operations (trustlines) are sent as they are.
  const ready = classic ? tx : await server.prepareTransaction(tx);
  ready.sign(courier);
  return sendAndWait(server, ready);
}

/** Deploys the vault for `publicKey` through the factory, paid by the courier. */
export async function deployVault(server, cfg, courier, factory, publicKey) {
  const { hash, result } = await courierSubmit(
    server,
    cfg,
    courier,
    Operation.invokeContractFunction({
      contract: factory,
      function: 'deploy',
      args: [nativeToScVal(publicKey, { type: 'bytes' })],
    }),
  );
  return { hash, vault: scValToNative(result.returnValue) };
}

/** Recipient checks before a transfer. Returns warnings (empty = fine) or throws. */
export async function checkRecipient(server, cfg, assetCode, to) {
  if (StrKey.isValidContract(to)) return [];
  if (!StrKey.isValidEd25519PublicKey(to)) throw new Error('not a valid Stellar address');
  let account;
  try {
    account = await server.getAccount(to);
  } catch {
    if (assetCode === 'XLM') return ['This account does not exist yet. Send at least 1 XLM so it can be created.'];
    throw new Error('this account does not exist yet, so it cannot hold this token');
  }
  void account;
  if (assetCode !== 'XLM') {
    const asset = knownAssets(cfg).find((a) => a.code === assetCode).asset;
    try {
      await server.getTrustline(to, asset);
    } catch {
      throw new Error(`the recipient has no ${assetCode} trustline, so it cannot receive ${assetCode}`);
    }
  }
  return [];
}

/**
 * Prepares a transfer out of the vault. Simulates it and returns everything the
 * confirmation screen shows. Nothing is signed yet.
 */
export async function prepareVaultTransfer(server, cfg, { courierPub, vault, sac, to, units }) {
  const op = Operation.invokeContractFunction({
    contract: sac,
    function: 'transfer',
    args: [Address.fromString(vault).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(units, { type: 'i128' })],
  });
  const account = await server.getAccount(courierPub);
  const draft = newTx(account, cfg).addOperation(op).build();
  const sim = await server.simulateTransaction(draft);
  if (!sim.result) throw new Error(simulationError(sim));
  const vaultEntries = sim.result.auth.filter((e) => e.credentials.type !== 'sorobanCredentialsSourceAccount');
  return {
    hostFnXdr: draft.operations[0].func.toXdr('base64'),
    authXdr: sim.result.auth.map((e) => e.toXdr('base64')),
    calls: vaultEntries.map((e) => decodeInvocation(e.rootInvocation)),
    feeStroops: BigInt(sim.minResourceFee ?? 0) + 100n,
  };
}

/** Signs the vault's authorization with ML-DSA-65 and submits through the courier. */
export async function sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret, hostFnXdr, authXdr }) {
  const entries = authXdr.map((b) => xdr.SorobanAuthorizationEntry.fromXdr(b, 'base64'));
  const latest = await server.getLatestLedger();
  const signed = await signVaultEntries(entries, vault, mlDsaSecret, latest.sequence + SIGNATURE_TTL_LEDGERS, cfg.passphrase);
  const func = xdr.HostFunction.fromXdr(hostFnXdr, 'base64');
  return courierSubmit(server, cfg, courier, Operation.invokeHostFunction({ func, auth: signed }));
}

/**
 * Moves everything on the courier above its reserve into the vault (exchange
 * deposits). Each asset is a separate transaction signed by the courier.
 */
export async function sweepCourier(server, cfg, courier, vault) {
  const results = [];
  for (const a of knownAssets(cfg)) {
    const held = await tokenBalance(server, cfg, a.sac, courier.publicKey());
    const keep = a.code === 'XLM' ? BigInt(COURIER_KEEP_XLM * 1e7) : 0n;
    const amount = held - keep;
    if (amount <= 0n) continue;
    const { hash } = await courierSubmit(
      server,
      cfg,
      courier,
      Operation.invokeContractFunction({
        contract: a.sac,
        function: 'transfer',
        args: [
          Address.fromString(courier.publicKey()).toScVal(),
          Address.fromString(vault).toScVal(),
          nativeToScVal(amount, { type: 'i128' }),
        ],
      }),
    );
    results.push({ code: a.code, units: amount, hash });
  }
  return results;
}

/** Opens a USDC trustline on the courier so exchanges can send it USDC. */
export async function addCourierTrustline(server, cfg, courier, code = 'USDC') {
  const asset = knownAssets(cfg).find((a) => a.code === code).asset;
  return courierSubmit(server, cfg, courier, Operation.changeTrust({ asset }), { classic: true });
}

/** XLM the account can spend: balance minus its reserve (base 2 x 0.5 XLM + 0.5 per subentry) and a fee buffer. */
export async function spendableXlm(server, address) {
  let entry;
  try {
    entry = await server.getAccountEntry(address);
  } catch {
    return 0n;
  }
  const reserve = BigInt(2 + entry.numSubEntries) * 5_000_000n;
  const feeBuffer = 1_000_000n;
  const spendable = BigInt(entry.balance) - reserve - feeBuffer;
  return spendable > 0n ? spendable : 0n;
}

/**
 * Courier rotation: moves the old courier's spendable XLM to the new courier.
 * Creates the new account if needed (needs at least 1 XLM). Classic operations.
 * Returns { hash, units } or null when there is not enough XLM to move.
 */
export async function moveCourierXlm(server, cfg, from, to) {
  const units = await spendableXlm(server, from.publicKey());
  let exists = true;
  try {
    await server.getAccount(to);
  } catch {
    exists = false;
  }
  if (units <= 0n || (!exists && units < 10_000_000n)) return null;
  const amount = formatUnits(units, 7);
  const op = exists
    ? Operation.payment({ destination: to, asset: Asset.native(), amount })
    : Operation.createAccount({ destination: to, startingBalance: amount });
  const { hash } = await courierSubmit(server, cfg, from, op, { classic: true });
  return { hash, units };
}

// Reflector (SEP-40) on mainnet, external CEX and DEX prices, quoted in USD.
const REFLECTOR_MAINNET = 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN';

/**
 * USD prices from the Reflector oracle on mainnet. Testnet tokens have no real
 * price, so this returns {} for testnet and the UI shows "test asset".
 */
export async function usdPrices(server, cfg, codes = ['XLM', 'USDC']) {
  if (cfg.name !== 'mainnet') return {};
  const decimals = await readCall(server, cfg, REFLECTOR_MAINNET, 'decimals');
  if (decimals === undefined) return {};
  const out = {};
  for (const code of codes) {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(code)]);
    const data = await readCall(server, cfg, REFLECTOR_MAINNET, 'lastprice', [asset]);
    if (data && data.price !== undefined) {
      out[code] = { usd: Number(data.price) / 10 ** Number(decimals), at: Number(data.timestamp) };
    }
  }
  return out;
}

function simulationError(sim) {
  const raw = String(sim.error ?? 'simulation failed');
  if (raw.includes('balance is not sufficient') || raw.includes('#10')) return 'not enough balance in the vault';
  if (raw.includes('trustline')) return 'the recipient cannot receive this token (no trustline)';
  return raw.split('\n')[0].slice(0, 200);
}
