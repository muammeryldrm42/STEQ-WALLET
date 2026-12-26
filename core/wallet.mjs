// Wallet operations against a Stellar RPC server. Pure functions: no storage,
// no browser APIs. The extension's background worker and the scripts both use them.
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { isMissing, newTx, sendAndWait, TX_LEDGERS } from './network.mjs';
import { marginResourceFee, maxNetworkFee, FeeTooHighError, DEFAULT_FEE_CAP_STROOPS, INCLUSION_FEE_STROOPS, MAX_PLAIN_FEE_STROOPS, TESTNET_FEE_CAP_STROOPS } from './fees.mjs';
import { enoughTestXlm } from './testnet.mjs';
import { COURIER_LEAVES_STROOPS } from './couriers.mjs';
import { signVaultEntries, decodeInvocation, entryAddress, matchesExpectedCalls, signDirectoryEntry, SIGNATURE_TTL_LEDGERS } from './steq-core.mjs';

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
    ...EXTRA_TOKENS[cfg.name].map((x) => {
      const asset = x.issuer ? new Asset(x.code, x.issuer) : undefined;
      return { code: x.code, name: x.name, decimals: x.decimals ?? 7, asset, sac: asset ? asset.contractId(cfg.passphrase) : x.sac };
    }),
  ];
}

/**
 * Extra swap tokens, each checked for a live Soroswap or Aquarius pool before it was added.
 * Mainnet ones are classic assets (their contract is the Stellar Asset Contract).
 * Testnet ones are Soroswap's own test tokens (plain Soroban tokens, no issuer).
 * A token is listed only if a 50 XLM round trip (XLM -> token -> XLM) through the
 * better of Soroswap and Aquarius gave back at least 85%.
 */
const EXTRA_TOKENS = {
  mainnet: [
    { code: 'EURC', name: 'Euro Coin', issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2' },
    { code: 'AQUA', name: 'Aquarius', issuer: 'GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA' },
    // From Soroswap's official token list (v1.6.3): the ones whose 50 XLM round trip
    // through Soroswap gave back at least 85%, checked on mainnet on 2026-12-15.
    { code: 'USTRY', name: 'Etherfuse USTRY', issuer: 'GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC' },
    { code: 'BLND', name: 'Blend', issuer: 'GDJEHTBE6ZHUXSWFI642DCGLUOECLHPF3KSXHPXTSTJ7E3JF6MQ5EZYY' },
    { code: 'BLNT', name: 'BLNT Protocol', issuer: 'GAP2ACGH3O6TRFAERGM4USJ6XWU3U2BFIK224JPV6NI3CUNEEEGTBTFB' },
    { code: 'DAWG', name: 'DAWG', issuer: 'GBVYKIM4QGW7NK3Q5S76GWMZMLAWYB6FB43JQ4J7ZOXHAA3LEZZGYHSD' },
    { code: 'XTAR', name: 'Dogstar', issuer: 'GAORYJ3KBDGIM7FFSKVUJHJ5NEFWIRDIAGGBJBJS7TY6ECZS53257IG4' },
    { code: 'CARBON', name: 'Stellarcarbon CARBON', issuer: 'GCBOATLWKXACOWKRRWORARDI2HFDSYPALMTS23YBZKHOB6XLW6CARBON' },
    { code: 'LIBRE', name: 'LIBRE', issuer: 'GAYCCWKECNGDRHYU3UTREBD2XLC3CUQN6FV22TKM4WCQER3IWR7TF5CY' },
    // Also from Soroswap's official token list, but with no usable Soroswap pool:
    // these trade through Aquarius pools (round trips checked on mainnet on 2026-12-15).
    { code: 'USDT0', name: 'USDT0', issuer: 'GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q' },
    { code: 'PYUSD', name: 'PayPal USD', issuer: 'GDQE7IXJ4HUHV6RQHIUPRJSEZE4DRS5WY577O2FY6YQ5LVWZ7JZTU2V5' },
    { code: 'USDY', name: 'Ondo U.S. Dollar Yield', issuer: 'GAJMPX5NBOG6TQFPQGRABJEEB2YE7RFRLUKJDZAZGAD5GFX4J7TADAZ6' },
    { code: 'USDGLO', name: 'Glo Dollar', issuer: 'GBBS25EGYQPGEZCGCFBKG4OAGFXU6DSOQBGTHELLJT3HZXZJ34HWS6XV' },
    { code: 'USDx', name: 'Decentralized USD Coin', issuer: 'GAVH5ZWACAY2PHPUG4FL3LHHJIYIHOFPSIUGM2KHK25CJWXHAV6QKDMN' },
    { code: 'yUSDC', name: 'yUSDC', issuer: 'GDGTVWSM4MGS4T7Z6W4RPWOCHE2I6RDFCIFZGS3DOA63LWQTRNZNTTFF' },
    { code: 'yXLM', name: 'yXLM by Ultra Capital', issuer: 'GARDNV3Q7YGT4AKSDF25LT32YSCCW4EV22Y2TV3I2PU2MMXJTEDL5T55' },
    { code: 'CETES', name: 'Etherfuse CETES', issuer: 'GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC' },
    { code: 'BTC', name: 'BTC by Ultra Capital', issuer: 'GDPJALI4AZKUU2W426U5WKMAT6CN3AJRPIIRYR2YM54TL2GDWO5O2MZM' },
    { code: 'ETH', name: 'ETH by Ultra Capital', issuer: 'GBFXOHVAS43OIWNIO7XLRJAHT3BICFEIKOJLZVXNT572MISM4CMGSOCC' },
    { code: 'XRP', name: 'XRP by Muyu Network', issuer: 'GBXRPL45NPHCVMFFAYZVUVFFVKSIZ362ZXFP7I2ETNQ3QKZMFLPRDTD5' },
    { code: 'VELO', name: 'VELO', issuer: 'GDM4RQUQQUVSKQA7S6EM7XBZP3FCGH4Q7CL6TABQ7B2BEJ5ERARM2M5M' },
    { code: 'SHX', name: 'Stronghold SHx', issuer: 'GDSTRSHXHGJ7ZIVRBXEYE5Q74XUVCUSEKEBR7UCHEUUEK72N7I7KJ6JH' },
    { code: 'XRF', name: 'Reflector xRF', issuer: 'GCHI6I3X62ND5XUMWINNNKXS2HPYZWKFQBZZYBSMHJ4MIP2XJXSZTXRF' },
    // From Sushi's Stellar token list (github.com/sushi-labs/sushi, src/stellar/config/tokens):
    // a plain Soroban token with 8 decimals and no classic issuer. Its pools are on Aquarius;
    // a 50 XLM round trip gave back 99.96% on mainnet on 2026-12-16. (SUSHI and xSolvBTC
    // from the same list have no XLM or USDC route, so they are left out.)
    { code: 'SolvBTC', name: 'Solv BTC', sac: 'CBIJBDNZNF4X35BJ4FFZWCDBSCKOP5NB4PLG4SNENRMLAPYG4P5FM6VN', decimals: 8 },
  ],
  testnet: [
    { code: 'EURC', name: 'EURC (Soroswap test token)', sac: 'CBQDUWBOHS7P4TZIJ3KUPUZQOWMKJC6CQPPFEONSV3BH4X27YVEXWNOT' },
    { code: 'XTAR', name: 'Dogstar (Soroswap test token)', sac: 'CCZGLAUBDKJSQK72QOZHVU7CUWKW45OZWYWCLL27AEK74U2OIBK6LXF2' },
    { code: 'XRP', name: 'XRP (Soroswap test token)', sac: 'CDDIA6HYANLPMDKBVQRIIXY3NA6S3TMHZFJUNPMBEJGZ5JSHN3E2TAUI' },
  ],
};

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

export async function simulateCall(server, cfg, contract, fn, args, source = SIM_SOURCE) {
  const tx = newTx(new Account(source, '0'), cfg)
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
    .build();
  return server.simulateTransaction(tx);
}

/** Reads a contract value without a transaction. Returns undefined on error. */
export async function readCall(server, cfg, contract, fn, args = []) {
  const sim = await simulateCall(server, cfg, contract, fn, args);
  if (!sim.result) return undefined;
  return scValToNative(sim.result.retval);
}

/**
 * A list a contract hands out in pages. How many there are and the first page are asked together, since most lists fit
 * in one; the other pages follow at once. A page that cannot be read is left out and reported through `partial`.
 * @param {Promise<unknown>} counting @param {(start: number) => Promise<unknown[] | undefined>} pageAt
 */
export async function countedPages(counting, pageAt, size, max, failed) {
  const [count, first] = await Promise.all([counting, pageAt(0)]);
  if (count === undefined) throw new Error(failed);
  const total = Number(count);
  const starts = Array.from({ length: Math.ceil(Math.min(total, max) / size) }, (_, i) => i * size);
  const pages = await Promise.all(starts.map((start) => (start === 0 ? first : pageAt(start))));
  return { total, pages: pages.filter((p) => p !== undefined), partial: pages.includes(undefined) };
}

/** Token balance of any address (G or C), in integer units. */
export async function tokenBalance(server, cfg, sac, holder) {
  const v = await readCall(server, cfg, sac, 'balance', [Address.fromString(holder).toScVal()]);
  return v === undefined ? 0n : BigInt(v);
}

/**
 * Balances of all known assets for `holder`, read straight from the ledger in
 * one getLedgerEntries request instead of one simulation per token (public RPCs
 * rate-limit bursts of simulations). Where the balance lives:
 *  - a contract (the vault) holding any token: the token contract's Balance(holder) entry
 *  - an account holding XLM: its account entry; a classic asset: its trustline
 *  - an account holding a contract-only token: the token's Balance(holder) entry
 * Tokens with no classic asset (testnet test tokens) fall back to simulating balance().
 * For an account, `line` says whether it has the trustline an asset needs to arrive there.
 */
export async function balances(server, cfg, holder) {
  const assets = knownAssets(cfg);
  const isAccount = StrKey.isValidEd25519PublicKey(holder);
  const keyFor = (a) => {
    if (isAccount && a.code === 'XLM') {
      return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(holder).xdrAccountId() }));
    }
    if (isAccount && a.asset) {
      return xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({ accountId: Keypair.fromPublicKey(holder).xdrAccountId(), asset: a.asset.toTrustLineXDRObject() }),
      );
    }
    if (!a.asset && a.code !== 'XLM') return null; // contract-only token: simulate below
    return xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(a.sac).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Balance'), Address.fromString(holder).toScVal()]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
  };
  const keys = assets.map(keyFor);
  const wanted = keys.filter(Boolean);
  const found = new Map();
  for (let i = 0; i < wanted.length; i += 100) {
    const res = await server.getLedgerEntries(...wanted.slice(i, i + 100));
    for (const e of res.entries ?? []) found.set(e.key.toXdr('base64'), e.val);
  }
  const amounts = await Promise.all(
    assets.map(async (a, i) => {
      const key = keys[i];
      if (!key) return tokenBalance(server, cfg, a.sac, holder);
      const val = found.get(key.toXdr('base64'));
      if (!val) return 0n;
      switch (val.type) {
        case 'account':
          return BigInt(String(val.account.balance));
        case 'trustline':
          return BigInt(String(val.trustLine.balance));
        case 'contractData': {
          const v = scValToNative(val.contractData.val);
          return BigInt(typeof v === 'object' && v !== null && 'amount' in v ? v.amount : v);
        }
        default:
          return 0n;
      }
    }),
  );
  return assets.map((a, i) => ({
    code: a.code,
    name: a.name,
    decimals: a.decimals,
    sac: a.sac,
    units: amounts[i],
    ...(isAccount && a.asset && a.code !== 'XLM' && { line: found.has(keys[i].toXdr('base64')) }),
  }));
}

/** Native XLM of a classic account, or null if the account does not exist yet. */
export async function accountXlm(server, cfg, address) {
  try {
    await server.getAccount(address);
  } catch (e) {
    if (!isMissing(e)) throw e;
    return null;
  }
  return tokenBalance(server, cfg, Asset.native().contractId(cfg.passphrase), address);
}

/** The vault address for a public key, as the factory computes it. */
export async function vaultAddressOf(server, cfg, factory, publicKey) {
  return readCall(server, cfg, factory, 'address_of', [nativeToScVal(publicKey, { type: 'bytes' })]);
}

/** The address the factory gives the vault of `publicKey`, worked out here so that no node has to be asked. */
export function vaultAddressFor(cfg, factory, publicKey) {
  const contractIdPreimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(factory).toScAddress(), salt: sha256(publicKey) }),
  );
  const networkId = sha256(new TextEncoder().encode(cfg.passphrase));
  return StrKey.encodeContract(sha256(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({ networkId, contractIdPreimage })).toXdr()));
}

/**
 * For each public key the vault that was created with it, in one ledger read: 'ours' when it still answers to that
 * key, 'moved' when its key was changed, 'none' when there is no such vault.
 * @returns {Promise<{ vault: string, state: 'ours' | 'moved' | 'none' }[]>}
 */
export async function vaultStates(server, cfg, factory, publicKeys) {
  const vaults = publicKeys.map((pk) => vaultAddressFor(cfg, factory, pk));
  const { entries } = await server.getLedgerEntries(...vaults.map((v) => new Contract(v).getFootprint()));
  const keyOf = new Map(
    (entries ?? []).map((e) => {
      const { contract, val } = e.val.contractData;
      const stored = val.instance?.storage?.find((x) => String(scValToNative(x.key)) === 'PublicKey');
      return [Address.fromScAddress(contract).toString(), stored ? bytesToHex(new Uint8Array(scValToNative(stored.val))) : ''];
    }),
  );
  return vaults.map((vault, i) => ({ vault, state: !keyOf.has(vault) ? 'none' : keyOf.get(vault) === bytesToHex(publicKeys[i]) ? 'ours' : 'moved' }));
}

/** True when a vault contract is live at `vault`. */
export async function vaultExists(server, cfg, vault) {
  const v = await readCall(server, cfg, vault, 'version');
  return v !== undefined;
}

/**
 * Simulates and assembles a Soroban transaction with headroom on the declared
 * resources. AMM pools can need a little more than the simulation saw if their
 * state moves before the transaction lands (a Sushi v3 swap crossing a tick
 * wrote 3,684 bytes against 3,516 simulated), and the network refuses a
 * transaction that goes over what it declared. Unused refundable fees come back.
 */
async function withResourceMargin(server, tx, cfg) {
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(simulationError(sim));
  const r = sim.transactionData.build().resources;
  sim.transactionData.setResources(
    Math.ceil(r.instructions * 1.2),
    Math.ceil(r.diskReadBytes * 1.2) + 256,
    Math.ceil(r.writeBytes * 1.3) + 256,
  );
  const fee = marginResourceFee(sim.minResourceFee);
  const most = maxNetworkFee(sim.minResourceFee);
  const large = Boolean(cfg.friendbot) && most > MAX_PLAIN_FEE_STROOPS; // only testnet can get this expensive
  sim.transactionData.setResourceFee(large ? 0n : fee);
  sim.minResourceFee = large ? '0' : fee.toString();
  const ready = rpc.assembleTransaction(tx, sim).build();
  return large ? { ready: withResourceFee(ready, fee, cfg), fee: most } : { ready, fee: BigInt(ready.fee) };
}

/** The same transaction with another resource fee. Built by hand: the SDK refuses one that does not fit into the fee field. */
function withResourceFee(tx, resourceFee, cfg) {
  const { ext, ...rest } = tx.toEnvelope().value.tx;
  const data = new SorobanDataBuilder(ext.value).setResourceFee(resourceFee).build();
  const raw = new xdr.Transaction({ ...rest, ext: xdr.TransactionExt.sorobanData(data) });
  return TransactionBuilder.fromXDR(xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx: raw, signatures: [] })).toXdr('base64'), cfg.passphrase);
}

/** Signs a transaction with the courier. A fee that does not fit into its fee field is paid by a fee bump around it. */
function signAndPay(tx, fee, courier, cfg) {
  tx.sign(courier);
  if (fee <= MAX_PLAIN_FEE_STROOPS) return tx;
  const bump = TransactionBuilder.buildFeeBumpTransaction(courier, INCLUSION_FEE_STROOPS.toString(), tx, cfg.passphrase);
  bump.sign(courier);
  return bump;
}

/** Refuses a fee ceiling above `maxFee`, or above the network's own limit when nobody approved one. */
function checkFee(fee, maxFee, cfg) {
  const limit = maxFee === undefined || maxFee === null ? (cfg.friendbot ? TESTNET_FEE_CAP_STROOPS : DEFAULT_FEE_CAP_STROOPS) : BigInt(maxFee);
  if (fee > limit) throw new FeeTooHighError(fee, limit);
}

/**
 * Builds, signs and sends a courier transaction. `maxFee` (stroops) is the most the
 * user approved; without it a 10 XLM ceiling applies. If the transaction would allow
 * a higher fee, nothing is signed and FeeTooHighError says what it would cost now.
 * On testnet the courier gets free XLM first when it cannot pay the fee and the
 * XLM the transaction itself takes from it (`spends`). `onSend` hears of every
 * transaction before it leaves (see sendAndWait).
 */
export async function courierSubmit(server, cfg, courier, op, { classic = false, maxFee, check, spends = 0n, onSend } = {}) {
  let attempt = 0;
  let funded = !cfg.friendbot || classic;
  for (;;) {
    const account = await server.getAccount(courier.publicKey());
    const last = Number((await server.getLatestLedger()).sequence) + TX_LEDGERS;
    const tx = newTx(account, cfg, last).addOperation(op).build();
    // Soroban operations need simulation for footprint and resource fees;
    // classic operations (trustlines) are sent as they are.
    const { ready, fee } = classic ? { ready: tx, fee: BigInt(tx.fee) } : await withResourceMargin(server, tx, cfg);
    check?.(ready); // looks at the exact transaction about to be signed, before any question about its fee
    checkFee(fee, maxFee, cfg);
    if (!funded) {
      funded = true;
      const waited = await enoughTestXlm(server, cfg, courier.publicKey(), fee + spends, () => spendableXlm(server, courier.publicKey()));
      if (waited) continue; // friendbot takes a while: build it again, with a new last ledger
    }
    try {
      return await sendAndWait(server, signAndPay(ready, fee, courier, cfg), { last, onSend });
    } catch (e) {
      // Right after another transaction an RPC node can still report the old sequence number. The
      // network then rejects this one outright (nothing ran, no fee), so it is safe to build it again.
      if (attempt >= 3 || !/send failed .*txBadSeq/.test(String(e?.message))) throw e;
      attempt++;
      await new Promise((r) => setTimeout(r, 2500 * attempt));
    }
  }
}

/** Deploys the vault for `publicKey` through the factory, paid by the courier. */
export async function deployVault(server, cfg, courier, factory, publicKey, { maxFee, onSend } = {}) {
  const { hash, result } = await courierSubmit(server, cfg, courier, deployOp(factory, publicKey), { maxFee, onSend });
  return { hash, result, vault: scValToNative(result.returnValue) };
}

const deployOp = (factory, publicKey) => Operation.invokeContractFunction({ contract: factory, function: 'deploy', args: [nativeToScVal(publicKey, { type: 'bytes' })] });

/** The most creating the vault for `publicKey` can cost right now (stroops). */
export async function vaultFee(server, cfg, factory, publicKey) {
  const sim = await server.simulateTransaction(newTx(new Account(SIM_SOURCE, '0'), cfg).addOperation(deployOp(factory, publicKey)).build());
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(simulationError(sim));
  return maxNetworkFee(sim.minResourceFee);
}

/** Recipient checks before a transfer. Returns warnings (empty = fine) or throws. */
export async function checkRecipient(server, cfg, assetCode, to) {
  if (StrKey.isValidContract(to)) return [];
  if (!StrKey.isValidEd25519PublicKey(to)) throw new Error('not a valid Stellar address');
  let account;
  try {
    account = await server.getAccount(to);
  } catch (e) {
    if (!isMissing(e)) throw e;
    if (assetCode === 'XLM') return ['This account does not exist yet. Send at least 1 XLM so it can be created.'];
    throw new Error('this account does not exist yet, so it cannot hold this token');
  }
  void account;
  const known = knownAssets(cfg).find((a) => a.code === assetCode);
  if (assetCode !== 'XLM' && known?.asset) {
    const asset = known.asset;
    try {
      await server.getTrustline(to, asset);
    } catch (e) {
      if (!isMissing(e)) throw e;
      throw new Error(`the recipient has no ${assetCode} trustline, so it cannot receive ${assetCode}`);
    }
  }
  return [];
}

/**
 * Prepares `rotate_key` on the vault itself: the vault's current ML-DSA-87 key
 * authorizes replacing itself with `newPublicKey` (2592 bytes). The vault keeps
 * its address, balances and NFTs; only the key that controls it changes.
 */
export async function prepareVaultRotate(server, cfg, { courierPub, vault, newPublicKey }) {
  const op = Operation.invokeContractFunction({ contract: vault, function: 'rotate_key', args: [nativeToScVal(newPublicKey, { type: 'bytes' })] });
  const account = await server.getAccount(courierPub);
  const draft = newTx(account, cfg).addOperation(op).build();
  const sim = await server.simulateTransaction(draft);
  if (!sim.result) throw new Error(simulationError(sim));
  const entries = sim.result.auth ?? [];
  const calls = entries.map((e) => decodeInvocation(e.rootInvocation));
  // What the vault's key signs comes back from a network node, so it has to be this key change and nothing else.
  if (!entries.every((e) => entryAddress(e) === vault) || !matchesExpectedCalls(calls, [{ contract: vault, fn: 'rotate_key', args: [newPublicKey] }])) {
    throw new Error('a network node answered with something other than this key change. Nothing was signed, try again');
  }
  return {
    hostFnXdr: draft.operations[0].func.toXdr('base64'),
    authXdr: entries.map((e) => e.toXdr('base64')),
    calls,
    feeStroops: maxNetworkFee(sim.minResourceFee),
  };
}

/** The ML-DSA-87 public key a vault currently obeys, or null when there is no vault. */
export async function vaultPublicKey(server, cfg, vault) {
  const v = await readCall(server, cfg, vault, 'public_key');
  return v ? new Uint8Array(v) : null;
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
  assertOwnCall(sim.result.auth ?? [], draft.operations[0].func, vault);
  return {
    hostFnXdr: draft.operations[0].func.toXdr('base64'),
    authXdr: (sim.result.auth ?? []).map((e) => e.toXdr('base64')),
    calls: (sim.result.auth ?? []).map((e) => decodeInvocation(e.rootInvocation)),
    feeStroops: maxNetworkFee(sim.minResourceFee),
  };
}

/**
 * SushiSwap v3 pools pass a per-minute oracle slot into their own swap call, and
 * that call sits inside the vault's authorization. An authorization recorded in
 * one minute is refused if the transaction lands in the next one, which easily
 * happens while the user reads the review screen. So right before signing a
 * Sushi swap: wait until the clock is safely inside a minute, simulate again and
 * take the fresh authorization, but only if every top-level call the vault
 * authorizes (contract, function and arguments: amounts, minimum out, path,
 * deadline) is exactly what the user reviewed.
 */
async function refreshMinuteBoundAuth(server, cfg, courierPub, hostFnXdr, entries) {
  const router = SUSHI_V3[cfg.name]?.router;
  const vaultEntries = (list) => list.filter((e) => e.credentials.type !== 'sorobanCredentialsSourceAccount');
  const roots = (list) => vaultEntries(list).map((e) => {
    const d = decodeInvocation(e.rootInvocation);
    return JSON.stringify({ contract: d.contract, fn: d.fn, args: d.args }, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  });
  const before = roots(entries);
  if (!router || !vaultEntries(entries).some((e) => decodeInvocation(e.rootInvocation).contract === router)) return entries;
  const sec = new Date().getUTCSeconds();
  // at most a 28 second wait, to second 8 of the next minute
  if (sec >= 40 || sec < 8) await new Promise((r) => setTimeout(r, ((68 - sec) % 60) * 1000));
  const func = xdr.HostFunction.fromXdr(hostFnXdr, 'base64');
  const account = await server.getAccount(courierPub);
  const draft = newTx(account, cfg).addOperation(Operation.invokeHostFunction({ func, auth: [] })).build();
  const sim = await server.simulateTransaction(draft);
  if (!sim.result) throw new Error(simulationError(sim));
  const fresh = sim.result.auth;
  const after = roots(fresh);
  if (fresh.length !== entries.length || after.length !== before.length || after.some((r, i) => r !== before[i])) {
    throw new Error('the swap changed since you reviewed it; please review it again');
  }
  return fresh;
}

/**
 * What gets signed comes back from the simulation on a network node. STEQ built the call itself, so the only thing that
 * may be asked for is that very call, once, by the vault: same contract, function and arguments. Refused is a call a
 * node made up, the same one twice, and anything asked of the courier, whose signature would cover it unseen. What goes
 * on inside the call is checked where a stranger's contract is involved (matchesExpectedCalls).
 */
export function assertOwnCall(entries, func, vault) {
  const own = func.invokeContract.toXdr('base64');
  const isOwn = (e) => {
    const root = e.rootInvocation.function;
    return entryAddress(e) === vault && root.type === 'sorobanAuthorizedFunctionTypeContractFn' && root.contractFn.toXdr('base64') === own;
  };
  if (entries.length > 1 || !entries.every(isOwn)) {
    throw new Error('something other than this transaction came back to be signed, for example another payment. Nothing was signed. Try again, and if it happens again with the same token, do not use it: it may be a scam');
  }
}

/** Signs the vault's authorization with ML-DSA-87 and submits through the courier. */
export async function sendPreparedVaultTx(server, cfg, { courier, vault, mlDsaSecret, hostFnXdr, authXdr, maxFee, onSend }) {
  const func = xdr.HostFunction.fromXdr(hostFnXdr, 'base64');
  let entries = authXdr.map((b) => xdr.SorobanAuthorizationEntry.fromXdr(b, 'base64'));
  entries = await refreshMinuteBoundAuth(server, cfg, courier.publicKey(), hostFnXdr, entries);
  assertOwnCall(entries, func, vault);
  const latest = await server.getLatestLedger();
  const signed = await signVaultEntries(entries, vault, mlDsaSecret, latest.sequence + SIGNATURE_TTL_LEDGERS, cfg.passphrase);
  return courierSubmit(server, cfg, courier, Operation.invokeHostFunction({ func, auth: signed }), { maxFee, onSend, check: (ready) => assertAuthUnchanged(ready, signed) });
}

/**
 * The last check before the courier signs a vault transaction: it must carry exactly the
 * authorizations the user saw (now signed by the vault) and nothing else. The transaction is
 * simulated once more just before signing, and a contract can behave differently that time.
 * The courier is the transaction's source, so its signature would also cover anything the
 * contract asks of the courier: a payment, for example, that no preview ever showed.
 */
export function assertAuthUnchanged(ready, shown) {
  const now = (ready.operations[0].auth ?? []).map((e) => e.toXdr('base64'));
  const seen = shown.map((e) => e.toXdr('base64'));
  if (now.length !== seen.length || now.some((e, i) => e !== seen[i])) {
    throw new Error('this contract now asks for an authorization that was not in the preview, such as a payment from your courier. Nothing was signed');
  }
}

/**
 * Prepares a contract call that a dApp asked the vault to sign (SEP-43
 * signTransaction). Only the host function is taken from the dApp's
 * transaction: it is simulated again with the courier as the source, so the
 * dApp cannot pick the fee payer, the fee or the authorizations.
 * Refuses anything the vault should never sign for a website:
 *  - authorization from the courier (source-account credentials),
 *  - calls that need other signers,
 *  - any call into the vault contract itself (key rotation, upgrade).
 */
export async function prepareDappCall(server, cfg, { courierPub, vault, func, errors, site = false }) {
  const account = await server.getAccount(courierPub);
  const draft = newTx(account, cfg).addOperation(Operation.invokeHostFunction({ func, auth: [] })).build();
  const sim = await server.simulateTransaction(draft);
  // a site can call any contract, whose error numbers mean something else: its request is put into words by the caller
  if (!sim.result) throw new Error(site ? String(sim.error ?? 'simulation failed') : simulationError(sim, errors));
  const entries = sim.result.auth ?? [];
  const calls = [];
  for (const e of entries) {
    if (e.credentials.type === 'sorobanCredentialsSourceAccount') {
      throw new Error('this transaction asks the courier (your fee payer) to authorize something; STEQ only lets websites use the vault');
    }
    const addr = entryAddress(e);
    if (addr !== vault) throw new Error(`this transaction also needs a signature from ${addr}, which STEQ cannot give`);
    const decoded = decodeInvocation(e.rootInvocation);
    if (touchesContract(decoded, vault)) throw new Error('websites cannot call your vault contract itself (key rotation or upgrade)');
    calls.push(decoded);
  }
  return {
    hostFnXdr: func.toXdr('base64'),
    authXdr: entries.map((e) => e.toXdr('base64')),
    calls,
    feeStroops: maxNetworkFee(sim.minResourceFee),
  };
}

/** True if the decoded invocation tree calls `contract` anywhere. */
export function touchesContract(decoded, contract) {
  return decoded.contract === contract || decoded.subs.some((s) => touchesContract(s, contract));
}

/** Signs the vault entries and returns the courier-signed transaction XDR without sending it. */
export async function signVaultTxXdr(server, cfg, { courier, vault, mlDsaSecret, hostFnXdr, authXdr, maxFee }) {
  const entries = authXdr.map((b) => xdr.SorobanAuthorizationEntry.fromXdr(b, 'base64'));
  const latest = await server.getLatestLedger();
  const signed = await signVaultEntries(entries, vault, mlDsaSecret, latest.sequence + SIGNATURE_TTL_LEDGERS, cfg.passphrase);
  const func = xdr.HostFunction.fromXdr(hostFnXdr, 'base64');
  const account = await server.getAccount(courier.publicKey());
  const tx = newTx(account, cfg).addOperation(Operation.invokeHostFunction({ func, auth: signed })).build();
  // same fee policy as the wallet's own transactions, and the same ceiling check
  const { ready, fee } = await withResourceMargin(server, tx, cfg);
  assertAuthUnchanged(ready, signed);
  checkFee(fee, maxFee, cfg);
  if (cfg.friendbot) await enoughTestXlm(server, cfg, courier.publicKey(), fee, () => spendableXlm(server, courier.publicKey()));
  return signAndPay(ready, fee, courier, cfg).toXDR();
}

/**
 * Moves everything on the courier into the vault: exchange deposits, or the whole
 * balance of an older Stellar wallet whose seed phrase was imported (the courier
 * is SEP-0005 account 0, the same G address Freighter and other SEP-0005 wallets use).
 * Balances come from one ledger read. Tokens go first, XLM last; the courier keeps
 * COURIER_KEEP_XLM (or less if its reserve leaves less) so it can keep paying fees.
 * Soroban allows one contract call per transaction, so each asset is its own
 * transaction, all signed by the courier in one go. `times` is how many times
 * above normal testnet's prices are (core/testnet.mjs): the courier keeps more then.
 */
export async function sweepCourier(server, cfg, courier, vault, times = 1) {
  const held = await balances(server, cfg, courier.publicKey());
  const order = [...held.filter((b) => b.code !== 'XLM'), ...held.filter((b) => b.code === 'XLM')];
  const results = [];
  for (const b of order) {
    let amount = b.units;
    if (b.code === 'XLM') {
      const spare = (await spendableXlm(server, courier.publicKey())) - stroopsFor(COURIER_FEE_CUSHION_XLM, times);
      amount = b.units - stroopsFor(COURIER_KEEP_XLM, times);
      if (spare < amount) amount = spare;
    }
    if (amount <= 0n) continue;
    const { hash } = await courierTokenTransfer(server, cfg, courier, b.sac, vault, amount);
    results.push({ code: b.code, units: amount, decimals: b.decimals, hash });
  }
  return results;
}

/** Moves `units` of any token contract from the courier to `to`, signed and paid by the courier. */
export async function courierTokenTransfer(server, cfg, courier, contract, to, units) {
  if (units <= 0n) throw new Error('enter an amount above 0');
  const from = courier.publicKey();
  const op = Operation.invokeContractFunction({
    contract,
    function: 'transfer',
    args: [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(units, { type: 'i128' })],
  });
  return courierSubmit(server, cfg, courier, op, {
    check: onlyThisTransfer(contract, [from, to, units], 'this token contract asked for more than the transfer itself; nothing was signed'),
    spends: contract === Asset.native().contractId(cfg.passphrase) ? units : 0n,
  });
}

/** A `check` for courierSubmit: the courier may authorize this one transfer and nothing else. */
function onlyThisTransfer(contract, args, message) {
  return (ready) => {
    const calls = courierAuthCalls(ready.operations[0].auth);
    if (calls.length && !matchesExpectedCalls(calls, [{ contract, fn: 'transfer', args }])) throw new Error(message);
  };
}

/**
 * What a transaction asks the courier itself to authorize. The courier is the transaction's
 * source, so its signature covers every one of these: they must be read before signing a call
 * to a contract anyone could have written.
 */
export function courierAuthCalls(entries) {
  return (entries ?? []).map((e) => {
    if (e.credentials.type !== 'sorobanCredentialsSourceAccount') throw new Error('this contract asks for a signature the courier cannot give');
    return decodeInvocation(e.rootInvocation);
  });
}

/** The most the courier pays to move one NFT (1 XLM): the contract is not STEQ's, so its cost is not trusted. */
export const COURIER_NFT_FEE_CAP_STROOPS = 10_000_000n;

/**
 * Moves an NFT from the courier to `to`. Anyone can send an "NFT" to the courier, so the
 * transaction is signed only when it authorizes that one transfer and nothing else (a scam
 * contract could ask for the courier's XLM in the same call).
 */
export async function courierNftTransfer(server, cfg, courier, contract, to, tokenId, { maxFee = COURIER_NFT_FEE_CAP_STROOPS } = {}) {
  const from = courier.publicKey();
  const check = onlyThisTransfer(contract, [from, to, tokenId], 'this NFT contract asked for more than the transfer itself (for example a payment). It may be a scam NFT; nothing was signed');
  const op = Operation.invokeContractFunction({
    contract,
    function: 'transfer',
    args: [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), xdr.ScVal.scvU32(tokenId)],
  });
  // testnet's money is free, and its prices can be far above these caps
  return courierSubmit(server, cfg, courier, op, { check, maxFee: cfg.friendbot ? undefined : maxFee < COURIER_NFT_FEE_CAP_STROOPS ? maxFee : COURIER_NFT_FEE_CAP_STROOPS });
}

/** What moving all of a courier's NFTs may cost in total when the courier changes (2 XLM). */
export const COURIER_NFT_BUDGET_STROOPS = 20_000_000n;

/**
 * The most the next NFT move may cost while the courier is being changed: never above the cap for
 * one NFT or what is left of the total, and never into `keep`, the XLM the next courier needs.
 * Anyone can send NFTs that are expensive to move, so without this they could use up the fee money.
 */
export function nftMoveAllowance({ spendable, keep, spent }) {
  const room = [COURIER_NFT_FEE_CAP_STROOPS, COURIER_NFT_BUDGET_STROOPS - spent, spendable - keep].reduce((a, b) => (b < a ? b : a));
  return room > 0n ? room : 0n;
}

/** XLM kept spendable on the courier so it can keep paying fees after a deposit. */
export const COURIER_FEE_CUSHION_XLM = 1.5;

/** What `xlm` buys at normal prices, in stroops, when prices are `times` as high. */
const stroopsFor = (xlm, times) => BigInt(Math.ceil(xlm * times * 1e7));

/** How much of each asset the courier can move to the vault without losing its ability to pay fees. */
export async function depositLimits(server, cfg, courier, times = 1) {
  const out = [];
  for (const a of knownAssets(cfg)) {
    const held = await tokenBalance(server, cfg, a.sac, courier);
    let max = held;
    if (a.code === 'XLM') {
      const spare = (await spendableXlm(server, courier)) - stroopsFor(COURIER_FEE_CUSHION_XLM, times);
      max = spare > 0n ? spare : 0n;
    }
    out.push({ code: a.code, decimals: a.decimals, held, max });
  }
  return out;
}

/** Moves a chosen amount of one asset from the courier to the vault (courier signs, Ed25519). */
export async function depositToVault(server, cfg, courier, vault, code, units) {
  const a = knownAssets(cfg).find((x) => x.code === code);
  if (!a) throw new Error('unknown asset');
  if (units <= 0n) throw new Error('enter an amount above 0');
  const limit = (await depositLimits(server, cfg, courier.publicKey())).find((x) => x.code === code);
  if (units > limit.max) {
    throw new Error(
      code === 'XLM'
        ? `at most ${formatUnits(limit.max, 7)} XLM: the courier keeps its reserve plus ${COURIER_FEE_CUSHION_XLM} XLM for fees`
        : `the courier holds only ${formatUnits(limit.max, a.decimals)} ${code}`,
    );
  }
  const { hash } = await courierTokenTransfer(server, cfg, courier, a.sac, vault, units);
  return { hash, units };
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
  } catch (e) {
    if (!isMissing(e)) throw e;
    return 0n;
  }
  const reserve = BigInt(2 + entry.numSubEntries) * 5_000_000n;
  const spendable = BigInt(entry.balance) - reserve - COURIER_LEAVES_STROOPS;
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
  } catch (e) {
    if (!isMissing(e)) throw e;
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

/** Removes the courier's trustline for `code` (it must hold none of it). Returns the hash, or null if there was nothing to remove. */
export async function removeCourierTrustline(server, cfg, courier, code = 'USDC') {
  const asset = knownAssets(cfg).find((a) => a.code === code)?.asset;
  if (!asset) return null;
  try {
    const { hash } = await courierSubmit(server, cfg, courier, Operation.changeTrust({ asset, limit: '0' }), { classic: true });
    return hash;
  } catch {
    return null; // no such trustline, or it still holds a balance
  }
}

/**
 * Closes the `from` courier into `to` (account merge), so its last XLM, the
 * account reserve included, moves too and nothing is left behind on the old key.
 * Only works when `from` has no trustlines or other subentries and `to` exists;
 * returns null otherwise (nothing is sent when the account clearly cannot merge).
 */
export async function closeCourierInto(server, cfg, from, to) {
  try {
    await server.getAccount(to);
  } catch (e) {
    if (!isMissing(e)) throw e;
    return null;
  }
  const holds = await balances(server, cfg, from.publicKey()).catch(() => []);
  if (holds.some((a) => a.code !== 'XLM' && BigInt(a.units ?? 0) > 0n)) return null;
  const before = await accountXlm(server, cfg, from.publicKey());
  try {
    const { hash } = await courierSubmit(server, cfg, from, Operation.accountMerge({ destination: to }), { classic: true });
    return { hash, units: before ?? 0n };
  } catch {
    return null; // trustlines or other subentries: the account cannot be closed
  }
}

/** Pays `units` XLM from one courier to another G address, creating the account if needed. */
export async function payCourier(server, cfg, from, to, units) {
  let exists = true;
  try {
    await server.getAccount(to);
  } catch (e) {
    if (!isMissing(e)) throw e;
    exists = false;
  }
  if (!exists && units < 10_000_000n) throw new Error('a new courier needs at least 1 XLM to be created');
  const amount = formatUnits(units, 7);
  const op = exists
    ? Operation.payment({ destination: to, asset: Asset.native(), amount })
    : Operation.createAccount({ destination: to, startingBalance: amount });
  return courierSubmit(server, cfg, from, op, { classic: true });
}

// Soroswap router (constant-product AMM). Addresses from github.com/soroswap/core public/*.contracts.json
export const SOROSWAP_ROUTER = {
  testnet: 'CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD',
  mainnet: 'CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH',
};

const pathScVal = (path) => xdr.ScVal.scvVec(path.map((a) => Address.fromString(a).toScVal()));

/** Output amount for `units` along a Soroswap path, or null if a pool on the path is missing. */
async function amountOut(server, cfg, path, units) {
  try {
    const out = await readCall(server, cfg, SOROSWAP_ROUTER[cfg.name], 'router_get_amounts_out', [nativeToScVal(units, { type: 'i128' }), pathScVal(path)]);
    if (!out) return null;
    return BigInt(out[out.length - 1]);
  } catch {
    return null;
  }
}

// Aquarius AMM router. Mainnet from github.com/soroswap/aggregator public/mainnet.json:
// its Aquarius adapter's get_protocol_address points at this router. Both are the ones the pools use (aquarius.mjs).
export const AQUARIUS_ROUTER = {
  testnet: 'CBCFTQSPDBAIZ6R6PJQKSQWKNKWH2QIV3I4J72SHWBIK3ADRRAM5A6GD',
  mainnet: 'CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK',
};

// Aquarius identifies a pair by its two tokens sorted by contract id bytes.
// No Node Buffer here: the extension's service worker has none, so bytes stay Uint8Array.
const compareBytes = (x, y) => {
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
};
const sortTokens = (a, b) => compareBytes(StrKey.decodeContract(a), StrKey.decodeContract(b));
const addrVec = (ts) => xdr.ScVal.scvVec(ts.map((x) => Address.fromString(x).toScVal()));
const poolKey = (k) => (k instanceof Uint8Array ? Uint8Array.from(k) : Uint8Array.from(String(k).split(',').map(Number)));

/** Best Aquarius pool for one hop: { out, tokens, pool (32-byte Uint8Array) } or null. */
async function aquaHop(server, cfg, tokenIn, tokenOut, units) {
  const router = AQUARIUS_ROUTER[cfg.name];
  if (!router || units <= 0n) return null;
  const tokens = [tokenIn, tokenOut].sort(sortTokens);
  let pools;
  try {
    pools = await readCall(server, cfg, router, 'get_pools', [addrVec(tokens)]);
  } catch {
    return null;
  }
  if (!pools) return null;
  const keys = (pools instanceof Map ? [...pools.keys()] : Object.keys(pools)).map(poolKey).filter((k) => k.length === 32);
  const outs = await Promise.all(
    keys.map((pool) =>
      readCall(server, cfg, router, 'estimate_swap', [
        addrVec(tokens),
        Address.fromString(tokenIn).toScVal(),
        Address.fromString(tokenOut).toScVal(),
        xdr.ScVal.scvBytes(pool),
        nativeToScVal(units, { type: 'u128' }),
      ]).catch(() => undefined),
    ),
  );
  let best = null;
  outs.forEach((o, i) => {
    if (o === undefined || o === null) return;
    const v = BigInt(o);
    if (v > 0n && (!best || v > best.out)) best = { out: v, tokens, pool: keys[i] };
  });
  return best;
}

/** Output along an Aquarius path, with the pool picked for each hop, or null. */
async function aquaPath(server, cfg, path, units) {
  const chain = [];
  let amount = units;
  for (let i = 0; i < path.length - 1; i++) {
    const hop = await aquaHop(server, cfg, path[i], path[i + 1], amount);
    if (!hop) return null;
    chain.push({ tokens: hop.tokens, pool: bytesToHex(hop.pool), tokenOut: path[i + 1] });
    amount = hop.out;
  }
  return { out: amount, chain };
}

/** Output of a fixed Aquarius chain (same pools) for another amount; used for price impact. */
async function aquaChainOut(server, cfg, tokenIn, chain, units) {
  let amount = units;
  let from = tokenIn;
  for (const c of chain) {
    const o = await readCall(server, cfg, AQUARIUS_ROUTER[cfg.name], 'estimate_swap', [
      addrVec(c.tokens),
      Address.fromString(from).toScVal(),
      Address.fromString(c.tokenOut).toScVal(),
      xdr.ScVal.scvBytes(hexToBytes(c.pool)),
      nativeToScVal(amount, { type: 'u128' }),
    ]).catch(() => undefined);
    if (o === undefined || o === null) return null;
    amount = BigInt(o);
    from = c.tokenOut;
  }
  return amount;
}

// SushiSwap v3 on Stellar (mainnet): concentrated-liquidity pools behind a router.
// Found from the router that swaps against Sushi's XLM/USDC pool; the pools'
// factory() is the factory below. Fee tiers as in Uniswap v3 (hundredths of a bip).
export const SUSHI_V3 = {
  mainnet: { router: 'CDMIM23WOUL5CZBKX3GOA3V5R5AMVIMTCP52KCDQORWELAPLJ27WZCHL', factory: 'CD3KRKGDRVWPXVB3VXLUMQKMX6XZ6Q2H334IVZD4XXNAMKSRVQL5GLYF' },
};
const SUSHI_FEES = [100, 500, 3000, 10000];
const sushiPoolCache = new Map(); // "a|b|fee" -> { at, exists }

/** Fee tiers that have a Sushi v3 pool for this pair (cached for 10 minutes). */
async function sushiFeesFor(server, cfg, a, b) {
  const sushi = SUSHI_V3[cfg.name];
  const out = [];
  await Promise.all(
    SUSHI_FEES.map(async (fee) => {
      const key = [a, b].sort().join('|') + '|' + fee;
      const hit = sushiPoolCache.get(key);
      let exists = hit && Date.now() - hit.at < 600_000 ? hit.exists : null;
      if (exists === null) {
        try {
          const pool = await readCall(server, cfg, sushi.factory, 'get_pool', [Address.fromString(a).toScVal(), Address.fromString(b).toScVal(), nativeToScVal(fee, { type: 'u32' })]);
          exists = Boolean(pool);
        } catch {
          exists = false;
        }
        sushiPoolCache.set(key, { at: Date.now(), exists });
      }
      if (exists) out.push(fee);
    }),
  );
  return out.sort((x, y) => x - y);
}

/** ExactInputParams for the Sushi v3 router (fields in the order Soroban sorts them). */
function sushiParams({ path, fees, amountIn, minOut = 0n, deadlineSec, sender, recipient }) {
  const e = (k, v) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });
  return xdr.ScVal.scvMap([
    e('amount_in', nativeToScVal(amountIn, { type: 'i128' })),
    e('amount_out_minimum', nativeToScVal(minOut, { type: 'i128' })),
    e('deadline', nativeToScVal(BigInt(deadlineSec), { type: 'u64' })),
    e('fees', xdr.ScVal.scvVec(fees.map((f) => nativeToScVal(f, { type: 'u32' })))),
    e('path', xdr.ScVal.scvVec(path.map((a) => Address.fromString(a).toScVal()))),
    e('recipient', Address.fromString(recipient).toScVal()),
    e('sender', Address.fromString(sender).toScVal()),
  ]);
}

/** Output of a Sushi v3 path with given fee tiers, or null. */
async function sushiOut(server, cfg, path, fees, units) {
  const sushi = SUSHI_V3[cfg.name];
  if (!sushi || units <= 0n) return null;
  // the quote is read-only; any valid address works as sender/recipient
  const anyone = sushi.router;
  try {
    const r = await readCall(server, cfg, sushi.router, 'quote_exact_input', [
      sushiParams({ path, fees, amountIn: units, deadlineSec: Math.floor(Date.now() / 1000) + 600, sender: anyone, recipient: anyone }),
    ]);
    const amount = BigInt(r?.amount ?? 0);
    return amount > 0n ? amount : null;
  } catch {
    return null;
  }
}

/** Best Sushi v3 quote along a path, trying every fee tier that has a pool on each hop. */
async function sushiPath(server, cfg, path, units) {
  if (!SUSHI_V3[cfg.name]) return null;
  const tiers = await Promise.all(path.slice(0, -1).map((a, i) => sushiFeesFor(server, cfg, a, path[i + 1])));
  if (tiers.some((t) => !t.length)) return null;
  let combos = [[]];
  for (const t of tiers) combos = combos.flatMap((c) => t.map((f) => [...c, f]));
  combos = combos.slice(0, 8);
  const outs = await Promise.all(combos.map((fees) => sushiOut(server, cfg, path, fees, units)));
  let best = null;
  outs.forEach((o, i) => {
    if (o !== null && (!best || o > best.out)) best = { out: o, fees: combos[i] };
  });
  return best;
}

// Curve StableSwap on Stellar (mainnet). Every pool the factory deployed is
// registered under a 0-based index (pool_count / pool_registration). The vault
// calls a pool's own exchange(caller, i, j, dx, min_dy, receiver); there is no router.
export const CURVE_STABLESWAP = {
  mainnet: { factory: 'CC2DWZ5RDSC5BZKEDQ5BABNUATX5EFJ4GCOENDXULEDVBHH2OKXFKYS5' },
};
const CURVE_TTL_MS = 10 * 60 * 1000;
const curveRegistry = new Map(); // network -> { at, pools: [{ pool, coins }] }

/** Curve pools on this network ({ pool, coins }), read from the factory and cached for 10 minutes. */
export async function curvePools(server, cfg) {
  const c = CURVE_STABLESWAP[cfg.name];
  if (!c) return [];
  const hit = curveRegistry.get(cfg.name);
  if (hit && Date.now() - hit.at < CURVE_TTL_MS) return hit.pools;
  const count = Number((await readCall(server, cfg, c.factory, 'pool_count')) ?? 0);
  const regs = await Promise.all(
    Array.from({ length: count }, (_, i) => readCall(server, cfg, c.factory, 'pool_registration', [nativeToScVal(i, { type: 'u32' })]).catch(() => null)),
  );
  const pools = regs.filter((r) => r?.pool && Array.isArray(r.coins)).map((r) => ({ pool: String(r.pool), coins: r.coins.map(String) }));
  curveRegistry.set(cfg.name, { at: Date.now(), pools });
  return pools;
}

/** Coins of a Curve pool from the cache, if the registry was read already (pool addresses are unique per network). */
export function curvePoolCoins(pool) {
  for (const r of curveRegistry.values()) {
    const p = r.pools.find((x) => x.pool === pool);
    if (p) return p.coins;
  }
  return null;
}

/** Output of one Curve pool for i -> j, or null if the pool cannot fill it. */
async function curveDy(server, cfg, pool, i, j, units) {
  if (units <= 0n) return null;
  try {
    const v = await readCall(server, cfg, pool, 'get_dy', [nativeToScVal(i, { type: 'u32' }), nativeToScVal(j, { type: 'u32' }), nativeToScVal(units, { type: 'i128' })]);
    const out = v === undefined ? 0n : BigInt(v);
    return out > 0n ? out : null;
  } catch {
    return null;
  }
}

/** Best Curve pool for a direct pair (Curve pools hold stablecoins, so only one-hop routes are tried). */
async function curvePath(server, cfg, path, units) {
  if (path.length !== 2) return null;
  const pools = (await curvePools(server, cfg)).filter((p) => p.coins.includes(path[0]) && p.coins.includes(path[1]));
  const outs = await Promise.all(
    pools.map(async (p) => {
      const i = p.coins.indexOf(path[0]);
      const j = p.coins.indexOf(path[1]);
      const out = await curveDy(server, cfg, p.pool, i, j, units);
      return out === null ? null : { out, curve: { pool: p.pool, i, j } };
    }),
  );
  let best = null;
  for (const o of outs) if (o && (!best || o.out > best.out)) best = o;
  return best;
}

/**
 * Quote for swapping `units` of one token into another.
 * Asks Soroswap, Aquarius, SushiSwap v3 and Curve (the last three on mainnet) for the direct pair and for one hop
 * through XLM or USDC (Curve: direct stablecoin pairs only), and keeps the route that pays the most. Each route stays
 * on one protocol. Price impact compares the quote with a quote for 1/1000 of
 * the amount on the same route (the pools' near-spot price).
 * Returns { out, impactBps, path, venue: 'soroswap' | 'aquarius' | 'sushi' | 'curve', chain?, fees?, curve? }.
 */
export async function quoteSwap(server, cfg, { fromSac, toSac, units, venues = ['soroswap', 'aquarius', 'sushi', 'curve'] }) {
  const [xlm, usdc] = knownAssets(cfg);
  const routes = [[fromSac, toSac]];
  for (const mid of [xlm.sac, usdc.sac]) if (mid !== fromSac && mid !== toSac) routes.push([fromSac, mid, toSac]);
  const none = Promise.resolve(routes.map(() => null));
  const [soro, aqua, sus, crv] = await Promise.all([
    venues.includes('soroswap') ? Promise.all(routes.map((r) => amountOut(server, cfg, r, units))) : none,
    AQUARIUS_ROUTER[cfg.name] && venues.includes('aquarius') ? Promise.all(routes.map((r) => aquaPath(server, cfg, r, units).catch(() => null))) : none,
    SUSHI_V3[cfg.name] && venues.includes('sushi') ? Promise.all(routes.map((r) => sushiPath(server, cfg, r, units).catch(() => null))) : none,
    CURVE_STABLESWAP[cfg.name] && venues.includes('curve') ? Promise.all(routes.map((r) => curvePath(server, cfg, r, units).catch(() => null))) : none,
  ]);
  let best = null;
  routes.forEach((path, i) => {
    const s = soro[i];
    if (s !== null && s > 0n && (!best || s > best.out)) best = { out: s, path, venue: 'soroswap' };
    const a = aqua[i];
    if (a && a.out > 0n && (!best || a.out > best.out)) best = { out: a.out, path, venue: 'aquarius', chain: a.chain };
    const su = sus[i];
    if (su && su.out > 0n && (!best || su.out > best.out)) best = { out: su.out, path, venue: 'sushi', fees: su.fees };
    const cv = crv[i];
    if (cv && cv.out > 0n && (!best || cv.out > best.out)) best = { out: cv.out, path, venue: 'curve', curve: cv.curve };
  });
  if (!best) throw new Error(SUSHI_V3[cfg.name] ? 'no liquidity for this pair on Soroswap, Aquarius, SushiSwap or Curve' : 'no liquidity for this pair on Soroswap or Aquarius');
  const small = units / 1000n > 0n ? units / 1000n : 1n;
  const smallOut =
    best.venue === 'aquarius'
      ? await aquaChainOut(server, cfg, fromSac, best.chain, small)
      : best.venue === 'sushi'
        ? await sushiOut(server, cfg, best.path, best.fees, small)
        : best.venue === 'curve'
          ? await curveDy(server, cfg, best.curve.pool, best.curve.i, best.curve.j, small)
          : await amountOut(server, cfg, best.path, small);
  let impactBps = 0;
  if (smallOut && smallOut > 0n) {
    const spotOut = (smallOut * units) / small;
    impactBps = spotOut > best.out ? Number(((spotOut - best.out) * 10000n) / spotOut) : 0;
  }
  return { ...best, impactBps };
}

/** The router call for a quoted swap (Soroswap swap_exact_tokens_for_tokens, Aquarius swap_chained, SushiSwap v3 swap_exact_input or a Curve pool's exchange). */
function swapOperation(cfg, { vault, fromSac, toSac, units, minOut, deadlineSec, path, venue, chain, fees, curve }) {
  if (venue === 'curve') {
    if (!curve?.pool) throw new Error('missing Curve pool');
    const vaultAddr = Address.fromString(vault).toScVal();
    return Operation.invokeContractFunction({
      contract: curve.pool,
      function: 'exchange',
      args: [vaultAddr, nativeToScVal(curve.i, { type: 'u32' }), nativeToScVal(curve.j, { type: 'u32' }), nativeToScVal(units, { type: 'i128' }), nativeToScVal(minOut, { type: 'i128' }), vaultAddr],
    });
  }
  if (venue === 'sushi') {
    if (!fees?.length) throw new Error('missing SushiSwap fee tiers');
    return Operation.invokeContractFunction({
      contract: SUSHI_V3[cfg.name].router,
      function: 'swap_exact_input',
      args: [sushiParams({ path: path ?? [fromSac, toSac], fees, amountIn: units, minOut, deadlineSec, sender: vault, recipient: vault })],
    });
  }
  if (venue === 'aquarius') {
    if (!chain?.length) throw new Error('missing Aquarius route');
    const hops = xdr.ScVal.scvVec(
      chain.map((c) => xdr.ScVal.scvVec([addrVec(c.tokens), xdr.ScVal.scvBytes(hexToBytes(c.pool)), Address.fromString(c.tokenOut).toScVal()])),
    );
    return Operation.invokeContractFunction({
      contract: AQUARIUS_ROUTER[cfg.name],
      function: 'swap_chained',
      args: [Address.fromString(vault).toScVal(), hops, Address.fromString(fromSac).toScVal(), nativeToScVal(units, { type: 'u128' }), nativeToScVal(minOut, { type: 'u128' })],
    });
  }
  return Operation.invokeContractFunction({
    contract: SOROSWAP_ROUTER[cfg.name],
    function: 'swap_exact_tokens_for_tokens',
    args: [
      nativeToScVal(units, { type: 'i128' }),
      nativeToScVal(minOut, { type: 'i128' }),
      pathScVal(path ?? [fromSac, toSac]),
      Address.fromString(vault).toScVal(),
      nativeToScVal(BigInt(deadlineSec), { type: 'u64' }),
    ],
  });
}

/** Prepares a swap from the vault through the quoted router and simulates it. */
export async function prepareVaultSwap(server, cfg, { courierPub, vault, fromSac, toSac, units, minOut, deadlineSec, path, venue = 'soroswap', chain, fees, curve }) {
  const op = swapOperation(cfg, { vault, fromSac, toSac, units, minOut, deadlineSec, path, venue, chain, fees, curve });
  const account = await server.getAccount(courierPub);
  const draft = newTx(account, cfg).addOperation(op).build();
  const sim = await server.simulateTransaction(draft);
  if (!sim.result) throw new Error(simulationError(sim));
  assertOwnCall(sim.result.auth ?? [], draft.operations[0].func, vault);
  return {
    hostFnXdr: draft.operations[0].func.toXdr('base64'),
    authXdr: (sim.result.auth ?? []).map((e) => e.toXdr('base64')),
    calls: (sim.result.auth ?? []).map((e) => decodeInvocation(e.rootInvocation)),
    feeStroops: maxNetworkFee(sim.minResourceFee),
  };
}

// Reflector (SEP-40) on mainnet, external CEX and DEX prices, quoted in USD.
const REFLECTOR_MAINNET = 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN';

/**
 * USD prices from the Reflector oracle on mainnet. Testnet tokens have no real
 * price, so this returns {} for testnet and the UI shows "test asset".
 */
export async function usdPrices(server, cfg, codes = ['XLM', 'USDC']) {
  if (cfg.name !== 'mainnet') return {};
  // only ask for symbols Reflector carries; unknown ones just cost a failed simulation
  const asked = codes.filter((code) => REFLECTOR_SYMBOL[code]);
  const [decimals, ...prices] = await Promise.all([oracleDecimals(server, cfg, REFLECTOR_MAINNET), ...asked.map((code) => oraclePrice(server, cfg, REFLECTOR_MAINNET, REFLECTOR_SYMBOL[code]))]);
  if (decimals === undefined) return {};
  const out = {};
  asked.forEach((code, i) => {
    const data = prices[i];
    if (data && data.price !== undefined) out[code] = { usd: Number(data.price) / 10 ** Number(decimals), at: Number(data.timestamp) };
  });
  return out;
}

const oraclePrice = (server, cfg, oracle, symbol) => readCall(server, cfg, oracle, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)])]);
const oracleScale = new Map();
/** How many decimals an oracle's prices have. That never changes, so it is asked once; questions at the same time share it. */
function oracleDecimals(server, cfg, oracle) {
  if (!oracleScale.has(oracle)) {
    const asking = readCall(server, cfg, oracle, 'decimals');
    oracleScale.set(oracle, asking);
    const forget = () => oracleScale.delete(oracle);
    asking.then((d) => d === undefined && forget(), forget);
  }
  return oracleScale.get(oracle);
}

/** Ledgers per events query; public mainnet RPCs refuse much larger ranges. */
const EVENTS_CHUNK = 4000;

const SCAN_LEDGERS = 2000; // per question: public nodes give up on a busier range after ten seconds
const SCAN_PARALLEL = 2;

/**
 * Reads the events that match `filters` between two ledgers, a piece at a time. When the nodes give up on
 * a piece, the result says how far it got (`lastLedger`, `complete`), so the next scan goes on from there.
 */
export async function scanEvents(server, filters, { startLedger, endLedger, step = SCAN_LEDGERS }) {
  const pieces = [];
  for (let from = startLedger; from <= endLedger; from += step) pieces.push([from, Math.min(from + step - 1, endLedger)]);
  const read = async ([from, to]) => {
    const events = [];
    let cursor;
    for (let page = 0; page < 10; page++) {
      const res = await server.getEvents(cursor ? { filters, cursor, limit: 1000 } : { startLedger: from, endLedger: to + 1, filters, limit: 1000 });
      const got = res.events ?? [];
      events.push(...got.filter((ev) => ev.ledger <= to));
      if (got.length < 1000 || got[got.length - 1].ledger > to) break; // a cursor has no end of its own
      cursor = res.cursor;
    }
    return events;
  };
  const events = [];
  let lastLedger = startLedger - 1;
  let error = null;
  for (let i = 0; i < pieces.length && !error; i += SCAN_PARALLEL) {
    const batch = pieces.slice(i, i + SCAN_PARALLEL);
    const got = await Promise.allSettled(batch.map(read));
    for (let j = 0; j < got.length && !error; j++) {
      if (got[j].status === 'rejected') error = got[j].reason;
      else {
        events.push(...got[j].value);
        lastLedger = batch[j][1];
      }
    }
  }
  if (error && lastLedger < startLedger) throw error;
  return { events, lastLedger, complete: !error };
}

/** The amount in a token's transfer event: a number, or a map with it (muxed recipients). Null for anything else, such as an NFT. */
function eventUnits(value) {
  if (value?.type === 'scvI128') return BigInt(scValToNative(value));
  if (value?.type !== 'scvMap') return null;
  const { amount } = scValToNative(value);
  return typeof amount === 'bigint' ? amount : null;
}

/** The id in an NFT's transfer or mint event: a u32, or a map with it (OpenZeppelin's newer contracts). Null for tokens. */
function eventTokenId(value) {
  if (value?.type === 'scvU32') return Number(scValToNative(value));
  if (value?.type !== 'scvMap') return null;
  const { token_id: id } = scValToNative(value);
  return Number.isInteger(id) ? id : null;
}

/**
 * Transfers received by any of `addresses` between two ledgers, from token
 * transfer events. Since Protocol 23 classic payments emit the same events, so
 * exchange deposits to the courier show up too. Every token counts: listed ones
 * come with their code and amount, any other one with its contract and raw units
 * (and `asset`, "CODE:ISSUER", when it is a classic asset).
 * Transfers between our own addresses are left out (the wallet logs those).
 * Returns { items: [{ hash, at, from, to, code, amount } | { hash, at, from, to, contract, units, asset }],
 * lastLedger, complete }, see scanEvents.
 */
export async function incomingTransfers(server, cfg, addresses, { startLedger, endLedger }) {
  const own = new Set(addresses);
  const listed = new Map(knownAssets(cfg).map((a) => [a.sac, a]));
  const transfer = xdr.ScVal.scvSymbol('transfer').toXDR('base64');
  const filters = addresses.slice(0, 5).map((addr) => {
    const to = Address.fromString(addr).toScVal().toXDR('base64');
    // "**": Stellar Asset Contract events have one more topic, the asset's name
    return { type: 'contract', topics: [[transfer, '*', to, '**']] };
  });
  const items = [];
  const { events, lastLedger, complete } = await scanEvents(server, filters, { startLedger, endLedger });
  for (const ev of events) {
    try {
      const sender = scValToNative(ev.topic[1]);
      const receiver = scValToNative(ev.topic[2]);
      if (!own.has(receiver) || own.has(sender)) continue;
      const units = eventUnits(ev.value);
      if (units === null || units <= 0n) continue;
      const contract = String(ev.contractId);
      const known = listed.get(contract);
      const seen = { hash: ev.txHash, at: Date.parse(ev.ledgerClosedAt), from: sender, to: receiver };
      if (known) items.push({ ...seen, code: known.code, amount: formatUnits(units, known.decimals) });
      else items.push({ ...seen, contract, units: String(units), asset: ev.topic[3] ? String(scValToNative(ev.topic[3])) : null });
    } catch {
      // an event we cannot decode is skipped, never guessed
    }
  }
  // A transfer paid by a contract inside a transaction this wallet sent (a swap's output
  // from a pool) is the wallet's own doing, not a gift from a stranger: mark it.
  const sources = new Map();
  const paidByContract = [...new Set(items.filter((it) => it.from.startsWith('C')).map((it) => it.hash))].slice(0, 60);
  await Promise.all(
    paidByContract.map(async (hash) => {
      try {
        const r = await server.getTransaction(hash);
        const tx = TransactionBuilder.fromXDR(r.envelopeXdr.toXdr('base64'), cfg.passphrase);
        sources.set(hash, (tx.innerTransaction ?? tx).source);
      } catch {
        /* unknown: shown like any other transfer */
      }
    }),
  );
  for (const it of items) if (own.has(sources.get(it.hash))) it.own = true;
  return { items: items.sort((a, b) => b.at - a.at), lastLedger, complete };
}

// Price oracles on mainnet. Contract addresses and feed ids from
// developers.stellar.org/docs/data/oracles/oracle-providers and docs.chain.link (network: Stellar).
const REDSTONE_SEP40 = 'CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF';
const CHAINLINK_PROXY = 'CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ';
const CHAINLINK_FEED = {
  XLM: '017be2f55a000332',
  USDC: '01a80ff216000332',
  EURC: '01962615c3000332',
  USDT0: '016d06ebb6000332', // USDT feed
  BTC: '01a0b4d920000332',
  ETH: '01d585327c000332',
};
// Reflector symbol per token. Wrapped BTC/ETH/XRP and USDT0 are priced as the
// underlying asset, so a depeg shows up as a deviation warning.
const REFLECTOR_SYMBOL = { XLM: 'XLM', USDC: 'USDC', EURC: 'EURC', USDT0: 'USDT', BTC: 'BTC', ETH: 'ETH', XRP: 'XRP' };
// A feed older than this is ignored. Push feeds for stablecoins only update on
// a 0.5% move or once a day, so the limits follow each provider's heartbeat.
const MAX_AGE_SEC = { Reflector: 30 * 60, RedStone: 26 * 3600, Chainlink: 26 * 3600 };
/** Feeds that differ from the median by more than this are called out. */
export const ORACLE_SPREAD_LIMIT = 0.02;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

async function reflectorPrice(server, cfg, code) {
  const symbol = REFLECTOR_SYMBOL[code];
  if (!symbol) return null;
  const dec = await readCall(server, cfg, REFLECTOR_MAINNET, 'decimals');
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(symbol)]);
  const d = await readCall(server, cfg, REFLECTOR_MAINNET, 'lastprice', [asset]);
  return d?.price !== undefined ? { usd: Number(d.price) / 10 ** Number(dec), at: Number(d.timestamp) } : null;
}

async function redstonePrice(server, cfg, code) {
  const a = knownAssets(cfg).find((x) => x.code === code);
  if (!a) return null; // RedStone answers null for tokens it has no feed for
  const dec = await readCall(server, cfg, REDSTONE_SEP40, 'decimals');
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), Address.fromString(a.sac).toScVal()]);
  const d = await readCall(server, cfg, REDSTONE_SEP40, 'lastprice', [asset]);
  return d?.price !== undefined ? { usd: Number(d.price) / 10 ** Number(dec), at: Number(d.timestamp) } : null;
}

async function chainlinkPrice(server, cfg, code) {
  const id = CHAINLINK_FEED[code];
  if (!id) return null;
  const r = await readCall(server, cfg, CHAINLINK_PROXY, 'latest_round', [
    xdr.ScVal.scvBytes(hexToBytes(id.padEnd(64, '0'))),
    nativeToScVal(18, { type: 'u32' }),
  ]);
  return r?.answer !== undefined ? { usd: Number(BigInt(r.answer)) / 1e18, at: Number(r.timestamp) } : null;
}

/**
 * USD price of each code from Reflector, RedStone and Chainlink (mainnet only).
 * Stale or missing feeds are dropped; the price is the median of the rest.
 * Returns { CODE: { usd, sources: [{ name, usd, ageSec, used }], spread } }.
 */
export async function oraclePrices(server, cfg, codes) {
  if (cfg.name !== 'mainnet') return {};
  const now = Math.floor(Date.now() / 1000);
  const readers = [
    ['Reflector', reflectorPrice],
    ['RedStone', redstonePrice],
    ['Chainlink', chainlinkPrice],
  ];
  const out = {};
  for (const code of codes) {
    const sources = await Promise.all(
      readers.map(async ([name, read]) => {
        const p = await read(server, cfg, code).catch(() => null);
        if (!p || !(p.usd > 0)) return null;
        const ageSec = Math.max(0, now - p.at);
        return { name, usd: p.usd, ageSec, used: ageSec <= MAX_AGE_SEC[name] };
      }),
    );
    const found = sources.filter(Boolean);
    const fresh = found.filter((s) => s.used);
    if (!fresh.length) {
      out[code] = { usd: null, sources: found, spread: 0 };
      continue;
    }
    const mid = median(fresh.map((s) => s.usd));
    const spread = Math.max(...fresh.map((s) => Math.abs(s.usd - mid) / mid));
    out[code] = { usd: mid, sources: found, spread };
  }
  return out;
}

// STEQ launchpad errors (numbered from 101 so they never clash with a token's own)
const LAUNCHPAD_ERRORS = {
  101: 'this token was not launched on the STEQ launchpad',
  102: 'enter an amount greater than zero',
  103: 'the dev fee is at most 1%',
  104: 'the price moved beyond your slippage limit, get a new quote',
  107: 'the pool cannot pay that much; try a smaller amount',
  108: 'the logo is too large',
  109: 'the logo must be a PNG, JPEG, GIF or WebP image',
  110: 'this token already has its logo; it can never be replaced',
  111: 'the description or a link is too long',
  112: 'there are no dev fees to claim yet',
  113: 'the symbol must be 1 to 12 letters A-Z or digits, and not the symbol of a real asset (XLM, USDC, BTC...)',
  114: 'a token with this symbol was already launched; every symbol can be launched once',
  115: 'your first buy can take at most 5% of the supply; buy less',
  116: 'this asset cannot be used as a quote asset',
  117: 'the price oracle has no fresh price right now; try again in a few minutes',
  118: 'this token has not graduated to the STEQ DEX yet',
  119: 'this pair already exists on the STEQ DEX; add liquidity to it instead',
  120: 'there is no STEQ DEX pair for this token and asset',
  121: 'too little liquidity; add more',
  122: 'you do not hold that many liquidity shares',
  123: 'choose another wallet: not the launchpad, the token or the dev itself',
  124: 'the dev fees of this token were already redirected; that can only be done once',
};

/** Why a call would fail, in words. `errors` explains the error numbers of the contract being called. */
function simulationError(sim, errors = {}) {
  const raw = String(sim.error ?? 'simulation failed');
  const own = errors[/Error\(Contract, #(\d+)\)/.exec(raw)?.[1]];
  if (own) return own;
  const lp = /Error\(Contract, #(1(0[1-9]|1[0-9]|2[0-4]))\)/.exec(raw);
  if (lp && LAUNCHPAD_ERRORS[lp[1]]) return LAUNCHPAD_ERRORS[lp[1]];
  if (raw.includes('balance is not sufficient') || raw.includes('#10')) return 'not enough balance in the vault';
  // SAC error #13: the receiving account has no trustline for the asset (or does not exist yet)
  if (raw.includes('trustline') || /Error\(Contract, #13\)/.test(raw)) return 'the receiving wallet cannot receive this asset: it has no trustline for it, or the account does not exist yet';
  if (raw.includes('InsufficientOutputAmount') || raw.includes('#507') || raw.includes('Error(Contract, #2')) {
    return 'the price moved beyond your slippage limit, get a new quote';
  }
  return raw.split('\n')[0].slice(0, 200);
}

// ---------- NFTs (SEP-50 / OpenZeppelin NonFungibleToken interface) ----------

/**
 * STEQ Genesis (contracts/demo-nft, STEQ logo artwork drawn on chain): the free
 * mint offered in every wallet's NFTs tab and on the dApp demo page. No limit per
 * address and no supply cap; the mint costs only the network fee. Deployed with
 * `npm run deploy:demo-nft -- <network> genesis-open`. Its artwork and metadata
 * name ML-DSA-87, the signature the vault uses since STEQ 0.4.
 */
export const DEMO_NFT = {
  testnet: 'CCX74JYCYW66UZNDVC6DVK7HAAH4MRHKNC46RZXMRAA6G3YM44D57QSX',
  mainnet: 'CC3SNEOJKUYWNSZEYCPJ2UP4W76ETV3DYTO7RQSCJURKL4X36FH4CDFC',
};
/** The unlimited STEQ Genesis from the ML-DSA-65 era (its art says ML-DSA-65), still shown if you hold one. */
export const GENESIS_65_NFT = {
  testnet: 'CAIH47QJYXYQLMCD2WHRGWFKWZU3T22S5MKT2XUB54KJUQXPGJJSJCYM',
  mainnet: 'CBIF63BHMDGSNSITOIZD6WFE6CBX7HM72GFH7ID6AMDGU3D7C5SGXQLU',
};
/** The first STEQ Genesis contracts (3 per address, which cannot be changed: no admin), still shown if you hold one. */
export const GENESIS_V1_NFT = {
  testnet: 'CB4VWOKL4ELSRAHQLQAGR74QDNTDXWGE3LZJKPVIZ4GKG363ETORWTP3',
  mainnet: 'CANH5ON22E4RPJ2RT5MEL7B2KCDJQ5YAURPRSDURZGNJXSTL5XMQNHWR',
};
/** The earlier testnet STEQ Lattice collection (generated lattice art), still shown if you hold one. */
export const LATTICE_NFT = { testnet: 'CDMIZSNBHLDNMLFGGPZDQWY4ER2JIA2SRVEQFAPUASEQ7LO74GMKRHAK' };
const MAX_NFTS_PER_COLLECTION = 50;

/**
 * What `owner` holds in one NFT contract: name, symbol, balance and token ids with
 * their metadata URIs. Token ids come from the enumerable `get_owner_token_id`;
 * for contracts without it, ids seen in recent transfer events (`hintIds`) are
 * checked one by one with `owner_of`. Returns null if this is not an NFT contract.
 */
export async function nftCollection(server, cfg, contract, owner, hintIds = []) {
  const ownerVal = Address.fromString(owner).toScVal();
  let name;
  let symbol;
  let balance;
  try {
    [name, symbol, balance] = await Promise.all([
      readCall(server, cfg, contract, 'name'),
      readCall(server, cfg, contract, 'symbol').catch(() => ''),
      readCall(server, cfg, contract, 'balance', [ownerVal]),
    ]);
  } catch {
    return null;
  }
  // a fungible token also has balance(); NFT balances are u32 counts
  if (typeof balance !== 'number') return null;
  const ids = [];
  const want = Math.min(balance, MAX_NFTS_PER_COLLECTION);
  let enumerable = want > 0;
  for (let i = 0; i < want && enumerable; i++) {
    try {
      const id = await readCall(server, cfg, contract, 'get_owner_token_id', [ownerVal, nativeToScVal(i, { type: 'u32' })]);
      // readCall gives undefined when the contract has no such function
      if (id === undefined || !Number.isInteger(Number(id))) enumerable = false;
      else ids.push(Number(id));
    } catch {
      enumerable = false;
    }
  }
  if (!enumerable) {
    ids.length = 0;
    for (const id of [...new Set(hintIds)].slice(0, MAX_NFTS_PER_COLLECTION)) {
      try {
        if ((await readCall(server, cfg, contract, 'owner_of', [nativeToScVal(id, { type: 'u32' })])) === owner) ids.push(id);
      } catch {
        // burned or not an id of this contract
      }
    }
  }
  const tokens = await Promise.all(
    ids.map(async (id) => ({
      id,
      uri: await readCall(server, cfg, contract, 'token_uri', [nativeToScVal(id, { type: 'u32' })]).catch(() => null),
    })),
  );
  return { contract, name: String(name), symbol: String(symbol ?? ''), balance, enumerable, tokens };
}

/**
 * NFT contracts that sent or minted tokens to `owner` in a ledger range, from
 * contract events: ("transfer", from, owner) or ("mint", owner) with the token id as
 * data. Transfers of tokens (amounts) are ignored. Returns { found: { contract: [ids] }, lastLedger, complete },
 * see scanEvents.
 */
export async function discoverNfts(server, cfg, owner, range) {
  const { found, lastLedger, complete } = await discoverNftsOf(server, cfg, [owner], range);
  return { found: found[owner], lastLedger, complete };
}

/** Addresses one search can cover: nodes take five topics per filter. */
export const NFT_OWNERS = 5;

/** The same for up to NFT_OWNERS addresses in one search, with `found` per address. */
export async function discoverNftsOf(server, cfg, owners, { startLedger, endLedger }) {
  const word = (w) => xdr.ScVal.scvSymbol(w).toXDR('base64');
  const ownerAt = new Map(owners.map((o) => [Address.fromString(o).toScVal().toXDR('base64'), o]));
  const filters = [
    { type: 'contract', topics: [...ownerAt.keys()].map((to) => [word('transfer'), '*', to]) },
    { type: 'contract', topics: [...ownerAt.keys()].map((to) => [word('mint'), to]) },
  ];
  const found = Object.fromEntries(owners.map((o) => [o, {}]));
  const { events, lastLedger, complete } = await scanEvents(server, filters, { startLedger, endLedger });
  for (const ev of events) {
    const id = eventTokenId(ev.value);
    // the receiver is the last topic of both kinds of events
    const owner = owners.length === 1 ? owners[0] : ownerAt.get(ev.topic.at(-1).toXDR('base64'));
    if (id !== null && owner) (found[owner][String(ev.contractId)] ??= []).push(id);
  }
  return { found, lastLedger, complete };
}

/** The host function for an NFT contract call made by the vault (transfer or mint). */
export function nftCall(contract, fn, args) {
  return Operation.invokeContractFunction({ contract, function: fn, args }).body.invokeHostFunctionOp.hostFunction;
}

// ---------- NFT marketplace (contracts/marketplace) ----------

/**
 * STEQ NFT marketplace: fixed-price listings held in escrow by the contract, no
 * fees and no admin. Listing, buying, cancelling and repricing are vault calls,
 * so each one is authorized with the vault's ML-DSA-87 signature.
 */
export const MARKETPLACE = {
  testnet: 'CC4ZPSRAC3CP75QBGYEQ7QCOW2HNWUHWZXK2L5NMVMZI723DTJRDPCAI',
  mainnet: 'CCVEFCI7LWS34NAFIIQG3GNLXUX5QKQZPPW2MMHALEPUV6EVGSMMNZCM',
};
// Listings read per simulation. Each listing is its own ledger entry, and a
// transaction may only touch about 100 entries, so stay well below that.
const MARKET_PAGE = 25;

const toListing = (l) => ({
  id: String(l.id),
  seller: String(l.seller),
  nft: String(l.nft),
  tokenId: Number(l.token_id),
  payToken: String(l.pay_token),
  price: BigInt(l.price),
  listedAt: Number(l.listed_at),
});

/**
 * Active listings: { id, seller, nft, tokenId, payToken, price (units), listedAt (unix seconds) }.
 * With `nft`, only that collection (its own index, which other collections cannot crowd out).
 * Reads at most `max` listings; returns { items, total }.
 */
export async function marketListingsPage(server, cfg, market, { nft, max = 500 } = {}) {
  const scope = nft ? [Address.fromString(nft).toScVal()] : [];
  // A simulation still returns the value of an archived (expired) entry, together with
  // what it would take to restore it, so expired listings and pages are read as usual.
  // A page that cannot be read at all is skipped and reported through `partial`.
  const read = async (fn, args) => {
    const sim = await simulateCall(server, cfg, market, fn, args);
    return sim?.result ? scValToNative(sim.result.retval) : undefined;
  };
  const pageAt = (start) => read(nft ? 'listings_of' : 'listings', [...scope, xdr.ScVal.scvU32(start), xdr.ScVal.scvU32(MARKET_PAGE)]);
  const { total, pages, partial } = await countedPages(read(nft ? 'count_of' : 'count', scope), pageAt, MARKET_PAGE, max, 'could not read the marketplace, try again');
  return { items: pages.flat().map(toListing), total, partial };
}

/** Every active listing (up to 500). */
export async function marketListings(server, cfg, market) {
  return (await marketListingsPage(server, cfg, market)).items;
}

/** One listing by id, or null when it is sold or cancelled. */
export async function marketListing(server, cfg, market, id) {
  const sim = await simulateCall(server, cfg, market, 'get_listing', [nativeToScVal(BigInt(id), { type: 'u64' })]);
  if (!sim?.result) throw new Error('could not read this listing, try again');
  const l = scValToNative(sim.result.retval);
  return l ? toListing(l) : null;
}

/** Sales count and volume per payment token (units) for one collection. */
export async function marketStats(server, cfg, market, nft) {
  const s = await readCall(server, cfg, market, 'stats', [Address.fromString(nft).toScVal()]);
  const volume = {};
  if (s?.volume) {
    const entries = s.volume instanceof Map ? [...s.volume.entries()] : Object.entries(s.volume);
    for (const [k, v] of entries) volume[String(k)] = BigInt(v);
  }
  return { sales: Number(s?.sales ?? 0), volume };
}

/** Host functions for the marketplace calls a vault makes. */
export const marketCalls = {
  list: (market, { vault, nft, tokenId, payToken, price }) =>
    nftCall(market, 'list', [
      Address.fromString(vault).toScVal(),
      Address.fromString(nft).toScVal(),
      xdr.ScVal.scvU32(tokenId),
      Address.fromString(payToken).toScVal(),
      nativeToScVal(BigInt(price), { type: 'i128' }),
    ]),
  buy: (market, { vault, id, payToken, price }) =>
    nftCall(market, 'buy', [
      Address.fromString(vault).toScVal(),
      nativeToScVal(BigInt(id), { type: 'u64' }),
      Address.fromString(payToken).toScVal(),
      nativeToScVal(BigInt(price), { type: 'i128' }),
    ]),
  cancel: (market, { id }) => nftCall(market, 'cancel', [nativeToScVal(BigInt(id), { type: 'u64' })]),
  setPrice: (market, { id, price }) => nftCall(market, 'set_price', [nativeToScVal(BigInt(id), { type: 'u64' }), nativeToScVal(BigInt(price), { type: 'i128' })]),
};

// ---------- vault directory (contracts/directory) ----------

/**
 * Finds a vault from the ML-DSA-87 key that controls it, after a key change (the
 * vault's address comes from the key it was created with, so new words alone do not
 * lead to it). An entry needs a signature from the key it is filed under and must run
 * the official vault code, both checked by the contract. The wallet checks the vault's
 * key again before using one.
 */
export const DIRECTORY = {
  testnet: 'CBVPWLECC4GCSV3LIK7IESYCPD4KNIU4X6GA3AL7JKLBNG7QDCTNYVPF',
  mainnet: 'CBCRH5YMHPQVH3J4VYZY7BVNDQWHWRMB6XBPH27X45U6XYU57NRU6LPD',
};

/** sha256 of an ML-DSA-87 public key, as the directory stores it. */
export function vaultKeyHash(publicKey) {
  return sha256(publicKey);
}

/**
 * Vaults the directory lists for `publicKey` that are still controlled by it.
 * Throws when a node does not answer, so that a listed vault is never taken for a missing one.
 * Returns { vaults, replaced, restore }: `replaced` are listed vaults that answer to another key
 * since. When the directory entry was archived, `restore` holds the simulation to restore it with
 * (restoreDirectoryEntry), and the lists are empty.
 */
export async function findVaultsByKey(server, cfg, publicKey) {
  const dir = DIRECTORY[cfg.name];
  const sim = await simulateCall(server, cfg, dir, 'vaults_of', [nativeToScVal(vaultKeyHash(publicKey), { type: 'bytes' })]);
  if (rpc.Api.isSimulationRestore(sim)) return { vaults: [], replaced: [], restore: sim };
  if (!sim.result) throw new Error(simulationError(sim));
  const listed = (scValToNative(sim.result.retval) ?? []).map(String);
  const want = bytesToHex(publicKey);
  const vaults = [];
  const replaced = [];
  for (const v of listed) {
    const pk = await vaultPublicKey(server, cfg, v);
    if (!pk) throw new Error('a vault that belongs to these words could not be read. Try again in a moment');
    (bytesToHex(pk) === want ? vaults : replaced).push(v);
  }
  return { vaults, replaced, restore: null };
}

/**
 * Which vault a key opens. The directory comes before the vault at the key's own address: only the owner of a key can
 * list a vault under it, while anyone can have the factory open an empty one for a key that is on the ledger, as every
 * key is once a vault was changed to it. Words that were replaced are told apart first: they open the vault that
 * answers to newer ones, so that the wallet says so, and no other listed one. Whoever has seen them could have put it there.
 * @param {{ vault: string | null, replaced: string | null } | null} listed from the directory, null when it did not answer
 * @param {{ vault: string, replaced: boolean } | null} created the vault at the address the factory gives this key
 */
export function vaultToOpen(listed, created) {
  if (created?.replaced) return created.vault;
  if (listed?.vault && !listed.replaced) return listed.vault;
  return created?.vault ?? listed?.replaced ?? null;
}

/** Brings an archived directory entry back (RestoreFootprint, paid by the courier). */
export async function restoreDirectoryEntry(server, cfg, courier, sim) {
  const account = await server.getAccount(courier.publicKey());
  const fee = String(BigInt(sim.restorePreamble.minResourceFee ?? 0) + 10_000n);
  const tx = new TransactionBuilder(account, { fee, networkPassphrase: cfg.passphrase })
    .setSorobanData(sim.restorePreamble.transactionData.build())
    .addOperation(Operation.restoreFootprint({}))
    .setTimeout(60)
    .build();
  tx.sign(courier);
  return sendAndWait(server, tx);
}

/** Records `vault` in the directory under the key that controls it. That key signs the entry, the courier only pays. */
export async function registerVault(server, cfg, { courier, vault, mlDsaSecret, maxFee, onSend }) {
  const dir = DIRECTORY[cfg.name];
  const signature = signDirectoryEntry(cfg.passphrase, dir, vault, mlDsaSecret);
  const func = nftCall(dir, 'register', [Address.fromString(vault).toScVal(), nativeToScVal(signature, { type: 'bytes' })]);
  const check = (ready) => {
    if (ready.operations[0].auth?.length) throw new Error('the vault directory asks for an authorization it does not need. Nothing was signed');
  };
  return courierSubmit(server, cfg, courier, Operation.invokeHostFunction({ func, auth: [] }), { check, maxFee, onSend });
}

// ---------- launchpad (contracts/launchpad) ----------

/**
 * STEQ launchpad: anyone can launch a fixed-supply token (1,000,000,000, no admin,
 * no mint) that trades on its own pool in the launchpad contract, against the quote
 * asset the dev picks (XLM, USDC, EURC or USDT0). The pool is a
 * constant-product curve with a virtual reserve worth $3,200 at launch, liquidity is locked
 * forever, a 0.3% pool fee stays in the pool and the dev (who launched it) may take
 * 0% to 1%, fixed at launch.
 * Launches and trades from a vault are authorized with ML-DSA-87.
 */
export const LAUNCHPAD = {
  testnet: 'CBABWCK6QHI7EKXZ7E64IPCAWUZW7XMBHYVUDW3FC2VEJUFIDJO4JT2V',
  mainnet: 'CB3NZHYFSDHB7NBXFVNQLU52SEQB222GSFX4ZY62HJWKCRT4E3N4M2TD',
};
/**
 * The price oracle the launchpad reads at each launch to start every token at $3,200:
 * Reflector on mainnet; on testnet a stand-in (contracts/test-oracle) with mainnet prices.
 */
export const LAUNCH_ORACLE = {
  testnet: 'CBR4P7HGGLJPIW3BGGGZTOLFO234Y2WFC2FBWACDIOYPEHF26JJIRZU6',
  mainnet: 'CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN',
};
/**
 * Assets a launch can trade against: { code, oracle (Reflector symbol), sac }.
 * Mainnet: XLM, Circle USDC, Circle EURC and USDT0.
 * Testnet: XLM and test versions from scripts/setup-launch-testnet.mjs.
 */
export const LAUNCH_QUOTES = {
  testnet: [
    { code: 'XLM', oracle: 'XLM', sac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC' },
    { code: 'USDC', oracle: 'USDC', sac: 'CBXTF6ISHSHJIYXXRXRCI43HPBFCR2ZKHZCV6VADRY5FDI27HM4UFGRO' },
    { code: 'EURC', oracle: 'EURC', sac: 'CCXCV7O3G55ZWBG7DW6XOJMOWJ7ECHACIME6E6KDNCQHICVLJC3IFTFI' },
    { code: 'USDT0', oracle: 'USDT', sac: 'CCCRJB7HLT5OAAEYUJ4VJWBG6QWB2DVOTXUS427B4CYKKRK3D77LN4AK' },
  ],
  mainnet: [
    { code: 'XLM', oracle: 'XLM', sac: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA' },
    { code: 'USDC', oracle: 'USDC', sac: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75' },
    // Circle EURC: EURC-GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2
    { code: 'EURC', oracle: 'EURC', sac: 'CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV' },
    { code: 'USDT0', oracle: 'USDT', sac: 'CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF' },
  ],
};
/** Every launch starts at this market value in US dollars. */
export const LAUNCH_START_USD = 3_200;
export const LAUNCH_SUPPLY = 1_000_000_000n * 10_000_000n;
export const LAUNCH_POOL_FEE_BPS = 30;
export const LAUNCH_MAX_CREATOR_FEE_BPS = 100;
// Pools read per simulation: each pool reads two ledger entries.
const LAUNCH_PAGE = 20;

const toPool = (p) => ({
  token: String(p.token),
  creator: String(p.dev),
  name: String(p.name),
  symbol: String(p.symbol),
  image: '',
  createdAt: Number(p.created_at),
  index: Number(p.index),
  quote: String(p.quote),
  virtualReserve: BigInt(p.virtual_reserve),
  quoteReserve: BigInt(p.quote_reserve),
  tokenReserve: BigInt(p.token_reserve),
  creatorFeeBps: Number(p.dev_fee_bps),
  devFees: BigInt(p.dev_fees ?? 0),
  devFeesClaimed: BigInt(p.dev_fees_claimed ?? 0),
  volume: BigInt(p.volume),
  trades: Number(p.trades),
  graduated: Boolean(p.graduated),
  // where the dev fees go if the dev redirected them (for good); null: to the dev
  feeTo: p.fee_to ? String(p.fee_to) : null,
  // filled in by launchpadPools / launchpadPool once graduated: the STEQ DEX pair and the supply left after the burn
  pair: null,
  supply: LAUNCH_SUPPLY,
});

/** A token graduates once its curve holds this many times its virtual reserve in real quote. */
export const LAUNCH_GRAD_MULT = 3n;

const toPair = (p) => ({
  token: String(p.token),
  quote: String(p.quote),
  dev: String(p.dev),
  devFeeBps: Number(p.dev_fee_bps),
  quoteReserve: BigInt(p.quote_reserve),
  tokenReserve: BigInt(p.token_reserve),
  shares: BigInt(p.shares),
  locked: BigInt(p.locked),
  devFees: BigInt(p.dev_fees),
  devFeesClaimed: BigInt(p.dev_fees_claimed),
  volume: BigInt(p.volume),
  trades: Number(p.trades),
  createdAt: Number(p.created_at),
});

/** Price of one whole token in the pool's quote asset: the curve's, or the graduation pair's. */
export function launchPrice(pool) {
  if (pool.graduated && pool.pair) return Number(pool.pair.quoteReserve) / Number(pool.pair.tokenReserve);
  return Number(BigInt(pool.virtualReserve) + BigInt(pool.quoteReserve)) / Number(pool.tokenReserve);
}

/** Market value of the supply in the pool's quote asset (after graduation the burned tokens are gone). */
export function launchMcap(pool) {
  return (launchPrice(pool) * Number(pool.supply ?? LAUNCH_SUPPLY)) / 1e7;
}

/** How far the curve is to graduation, 0 to 1 (1 once graduated). */
export function launchBonded(pool) {
  if (pool.graduated) return 1;
  const line = BigInt(pool.virtualReserve) * LAUNCH_GRAD_MULT;
  return line > 0n ? Math.min(1, Number(BigInt(pool.quoteReserve)) / Number(line)) : 0;
}

/** Real liquidity in a pool, in its quote asset: the curve's real quote, or the pair's quote reserve. */
export function launchLiquidity(pool) {
  return pool.graduated && pool.pair ? pool.pair.quoteReserve : BigInt(pool.quoteReserve);
}

/** Fills in the graduation pair and remaining supply of graduated pools. */
async function withPairs(server, cfg, launchpad, pools) {
  await Promise.all(
    pools
      .filter((p) => p.graduated)
      .map(async (p) => {
        const [pr, sup] = await Promise.all([
          readCall(server, cfg, launchpad, 'pair', [Address.fromString(p.token).toScVal(), Address.fromString(p.quote).toScVal()]),
          readCall(server, cfg, p.token, 'total_supply'),
        ]);
        if (pr) p.pair = toPair(pr);
        if (sup !== undefined) p.supply = BigInt(sup);
      }),
  );
  return pools;
}

/**
 * Whether `to` can receive the asset of Stellar Asset Contract `sac` right now: a contract (C...)
 * always can; an account (G...) must exist and, for a classic asset other than XLM, hold a
 * trustline to it. Returns null if it can, or the reason it cannot.
 */
export async function canReceive(server, cfg, sac, to) {
  if (StrKey.isValidContract(to)) return null;
  if (!StrKey.isValidEd25519PublicKey(to)) return 'not a valid Stellar address';
  try {
    await server.getAccount(to);
  } catch (e) {
    if (!isMissing(e)) throw e;
    return 'this account does not exist yet';
  }
  const name = await readCall(server, cfg, sac, 'name');
  if (name === undefined) return 'could not read the asset, try again';
  const n = String(name);
  if (n === 'native' || !n.includes(':')) return null; // XLM, or a contract token: no trustline needed
  const [code, issuer] = n.split(':');
  if (to === issuer) return null; // an issuer takes its own asset back without one
  try {
    await server.getTrustline(to, new Asset(code, issuer));
    return null;
  } catch (e) {
    if (!isMissing(e)) throw e;
    return `this account has no ${code} trustline, so it cannot receive ${code}`;
  }
}

/** Every STEQ DEX pair of a token, the graduation pair first. Empty before graduation. */
export async function launchpadPairs(server, cfg, launchpad, token) {
  const v = await readCall(server, cfg, launchpad, 'pairs_of', [Address.fromString(token).toScVal()]);
  if (v === undefined) throw new Error('could not read the STEQ DEX pairs, try again');
  return v.map(toPair);
}

/** Liquidity shares `owner` holds in a pair. */
export async function launchpadShare(server, cfg, launchpad, token, quote, owner) {
  const v = await readCall(server, cfg, launchpad, 'share', [Address.fromString(token).toScVal(), Address.fromString(quote).toScVal(), Address.fromString(owner).toScVal()]);
  return v === undefined ? 0n : BigInt(v);
}

/** What a swap on a pair would pay right now, after fees. */
export async function launchpadSwapQuote(server, cfg, launchpad, { token, quote, buy, amount }) {
  const v = await readCall(server, cfg, launchpad, 'quote_swap', [
    Address.fromString(token).toScVal(),
    Address.fromString(quote).toScVal(),
    xdr.ScVal.scvBool(Boolean(buy)),
    nativeToScVal(BigInt(amount), { type: 'i128' }),
  ]);
  if (v === undefined) throw new Error('could not get a quote, try again');
  return BigInt(v);
}

/** The part of `amount` a buy would use: all of it, except the buy that reaches the graduation line. */
export async function launchpadQuoteUsed(server, cfg, launchpad, token, amount) {
  const v = await readCall(server, cfg, launchpad, 'quote_used', [Address.fromString(token).toScVal(), nativeToScVal(BigInt(amount), { type: 'i128' })]);
  if (v === undefined) throw new Error('could not get a quote, try again');
  return BigInt(v);
}

/**
 * Adding liquidity at a pair's ratio (as the contract does it): from at most `maxToken` and
 * `maxQuote`, the amounts taken and the shares made.
 */
export function launchAddLiquidity(pair, maxToken, maxQuote) {
  const rT = pair.tokenReserve;
  const rQ = pair.quoteReserve;
  const S = pair.shares;
  maxToken = BigInt(maxToken);
  maxQuote = BigInt(maxQuote);
  if (maxToken <= 0n || maxQuote <= 0n || rT <= 0n || rQ <= 0n) return { token: 0n, quote: 0n, shares: 0n };
  const qNeed = (maxToken * rQ + rT - 1n) / rT;
  let t, q;
  if (qNeed <= maxQuote) {
    t = maxToken;
    q = qNeed;
  } else {
    const tNeed = (maxQuote * rT + rQ - 1n) / rQ;
    t = tNeed < maxToken ? tNeed : maxToken;
    q = maxQuote;
  }
  const a = (t * S) / rT;
  const b = (q * S) / rQ;
  return { token: t, quote: q, shares: a < b ? a : b };
}

/** What taking `shares` out of a pair pays: { token, quote }. */
export function launchRemoveLiquidity(pair, shares) {
  shares = BigInt(shares);
  if (pair.shares <= 0n) return { token: 0n, quote: 0n };
  return { token: (shares * pair.tokenReserve) / pair.shares, quote: (shares * pair.quoteReserve) / pair.shares };
}

/** The quote asset entry ({ code, oracle, sac }) for a contract address on a network. */
export function launchQuoteOf(network, sac) {
  return (LAUNCH_QUOTES[network] ?? []).find((q) => q.sac === sac) ?? null;
}

/** USD price of a quote asset from the launchpad's own oracle (the price a launch would use), or null. */
export async function launchOraclePrice(server, cfg, network, code) {
  const q = (LAUNCH_QUOTES[network] ?? []).find((x) => x.code === code);
  const oracle = LAUNCH_ORACLE[network];
  if (!q || !oracle) return null;
  const [dec, d] = await Promise.all([oracleDecimals(server, cfg, oracle), oraclePrice(server, cfg, oracle, q.oracle)]);
  if (!d || dec === undefined) return null;
  return { usd: Number(d.price) / 10 ** Number(dec), at: Number(d.timestamp) };
}

/** Every pool, newest last: { items, total, partial }. */
export async function launchpadPools(server, cfg, launchpad, { max = 500 } = {}) {
  const pageAt = (start) => readCall(server, cfg, launchpad, 'pools', [xdr.ScVal.scvU32(start), xdr.ScVal.scvU32(LAUNCH_PAGE)]);
  const { total, pages, partial } = await countedPages(readCall(server, cfg, launchpad, 'count'), pageAt, LAUNCH_PAGE, max, 'could not read the launchpad, try again');
  const items = pages.flat().map(toPool);
  await withPairs(server, cfg, launchpad, items);
  return { items, total, partial };
}

/** One pool, or null if the token was not launched here. */
export async function launchpadPool(server, cfg, launchpad, token) {
  const p = await readCall(server, cfg, launchpad, 'pool', [Address.fromString(token).toScVal()]);
  if (!p) return null;
  return (await withPairs(server, cfg, launchpad, [toPool(p)]))[0];
}

/** What a buy (XLM in, stroops) or sell (tokens in, units) would return right now. */
export async function launchpadQuote(server, cfg, launchpad, side, token, amount) {
  const v = await readCall(server, cfg, launchpad, side === 'buy' ? 'quote_buy' : 'quote_sell', [
    Address.fromString(token).toScVal(),
    nativeToScVal(BigInt(amount), { type: 'i128' }),
  ]);
  if (v === undefined) throw new Error('could not get a quote, try again');
  return BigInt(v);
}

/** Balances of many launch tokens (or asset contracts) for one holder, in one ledger read. */
export async function launchBalances(server, tokens, holder) {
  const keys = tokens.map((t) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(t).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Balance'), Address.fromString(holder).toScVal()]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const found = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    const res = await server.getLedgerEntries(...keys.slice(i, i + 100));
    for (const e of res.entries ?? []) found.set(e.key.toXdr('base64'), e.val);
  }
  const out = {};
  tokens.forEach((t, i) => {
    const val = found.get(keys[i].toXdr('base64'));
    // launch tokens store a bare i128; Stellar Asset Contracts store { amount, authorized, clawback }
    try {
      const v = val ? scValToNative(val.contractData.val) : 0n;
      out[t] = BigInt(typeof v === 'object' && v !== null && 'amount' in v ? v.amount : v);
    } catch {
      out[t] = 0n; // a contract of someone else's that keeps something different there
    }
  });
  return out;
}

export const LAUNCH_INFO_FIELDS = ['description', 'website', 'x', 'telegram', 'other'];
export const LAUNCH_MAX_DESCRIPTION = 280;
export const LAUNCH_MAX_LINK = 120;
/** The dev's first buy may take at most 5% of the supply. */
export const LAUNCH_MAX_FIRST_BUY_BPS = 500n;
/** Symbols the launchpad refuses, so no launch can pose as a real asset (same list as the contract). */
export const LAUNCH_RESERVED_SYMBOLS = ['XLM', 'USDC', 'EURC', 'USDT', 'BTC', 'ETH', 'SOL', 'AQUA', 'YXLM', 'PYUSD', 'USD', 'EUR'];

/** Host function for sending a launch token from the vault: transfer(vault, to, units). */
export function launchTokenTransferCall(token, { vault, to, units }) {
  return nftCall(token, 'transfer', [Address.fromString(vault).toScVal(), Address.fromString(to).toScVal(), nativeToScVal(BigInt(units), { type: 'i128' })]);
}

/** The token already launched with `symbol`, or null. Every symbol can be launched once. */
export async function launchTokenOf(server, cfg, launchpad, symbol) {
  const v = await readCall(server, cfg, launchpad, 'token_of', [nativeToScVal(String(symbol), { type: 'string' })]);
  return v ? String(v) : null;
}

/** The launchpad's Info struct as an ScVal (a map with its fields in key order). */
export function launchInfoScVal(info = {}) {
  const keys = [...LAUNCH_INFO_FIELDS].sort();
  return xdr.ScVal.scvMap(keys.map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: nativeToScVal(String(info[k] ?? ''), { type: 'string' }) })));
}

/** The description and links a dev wrote at launch, or null. */
export async function launchpadInfo(server, cfg, launchpad, token) {
  const v = await readCall(server, cfg, launchpad, 'info', [Address.fromString(token).toScVal()]);
  if (!v) return null;
  return Object.fromEntries(LAUNCH_INFO_FIELDS.map((k) => [k, String(v[k] ?? '')]));
}

/** Host functions for the launchpad calls a vault makes. */
export const launchpadCalls = {
  launch: (lp, { vault, name, symbol, quote, feeBps, logo, info, salt, firstBuy, minOut }) =>
    nftCall(lp, 'launch', [
      Address.fromString(vault).toScVal(),
      nativeToScVal(String(name), { type: 'string' }),
      nativeToScVal(String(symbol), { type: 'string' }),
      Address.fromString(quote).toScVal(),
      xdr.ScVal.scvU32(feeBps),
      nativeToScVal(logo ?? new Uint8Array(0), { type: 'bytes' }),
      launchInfoScVal(info),
      nativeToScVal(salt, { type: 'bytes' }),
      nativeToScVal(BigInt(firstBuy), { type: 'i128' }),
      nativeToScVal(BigInt(minOut), { type: 'i128' }),
    ]),
  buy: (lp, { vault, token, amount, minOut }) =>
    nftCall(lp, 'buy', [Address.fromString(vault).toScVal(), Address.fromString(token).toScVal(), nativeToScVal(BigInt(amount), { type: 'i128' }), nativeToScVal(BigInt(minOut), { type: 'i128' })]),
  claim: (lp, { token }) => nftCall(lp, 'claim', [Address.fromString(token).toScVal()]),
  // sends all of the token's dev fees to `to` from now on, for good (once only; the dev stays the dev)
  redirectFees: (lp, { token, to }) => nftCall(lp, 'redirect_fees', [Address.fromString(token).toScVal(), Address.fromString(to).toScVal()]),
  sell: (lp, { vault, token, amount, minOut }) =>
    nftCall(lp, 'sell', [Address.fromString(vault).toScVal(), Address.fromString(token).toScVal(), nativeToScVal(BigInt(amount), { type: 'i128' }), nativeToScVal(BigInt(minOut), { type: 'i128' })]),
  // ---- STEQ DEX ----
  swap: (lp, { vault, token, quote, buy, amount, minOut }) =>
    nftCall(lp, 'swap', [
      Address.fromString(vault).toScVal(),
      Address.fromString(token).toScVal(),
      Address.fromString(quote).toScVal(),
      xdr.ScVal.scvBool(Boolean(buy)),
      nativeToScVal(BigInt(amount), { type: 'i128' }),
      nativeToScVal(BigInt(minOut), { type: 'i128' }),
    ]),
  addLiquidity: (lp, { vault, token, quote, maxToken, maxQuote, minShares }) =>
    nftCall(lp, 'add_liquidity', [
      Address.fromString(vault).toScVal(),
      Address.fromString(token).toScVal(),
      Address.fromString(quote).toScVal(),
      nativeToScVal(BigInt(maxToken), { type: 'i128' }),
      nativeToScVal(BigInt(maxQuote), { type: 'i128' }),
      nativeToScVal(BigInt(minShares), { type: 'i128' }),
    ]),
  removeLiquidity: (lp, { vault, token, quote, shares, minToken, minQuote }) =>
    nftCall(lp, 'remove_liquidity', [
      Address.fromString(vault).toScVal(),
      Address.fromString(token).toScVal(),
      Address.fromString(quote).toScVal(),
      nativeToScVal(BigInt(shares), { type: 'i128' }),
      nativeToScVal(BigInt(minToken), { type: 'i128' }),
      nativeToScVal(BigInt(minQuote), { type: 'i128' }),
    ]),
  createPair: (lp, { vault, token, quote, tokenAmount, quoteAmount }) =>
    nftCall(lp, 'create_pair', [
      Address.fromString(vault).toScVal(),
      Address.fromString(token).toScVal(),
      Address.fromString(quote).toScVal(),
      nativeToScVal(BigInt(tokenAmount), { type: 'i128' }),
      nativeToScVal(BigInt(quoteAmount), { type: 'i128' }),
    ]),
  claimPair: (lp, { token, quote }) => nftCall(lp, 'claim_pair', [Address.fromString(token).toScVal(), Address.fromString(quote).toScVal()]),
};

/**
 * Trades of one token between two ledgers, from the launchpad's `trade` events:
 * [{ ledger, at, hash, trader, buy, amount, tokens, creatorFee, quoteReserve, tokenReserve }] (amounts in the pool's quote asset).
 */
export async function launchpadTrades(server, cfg, launchpad, token, { startLedger, endLedger }) {
  const filters = [
    {
      type: 'contract',
      contractIds: [launchpad],
      topics: [[xdr.ScVal.scvSymbol('trade').toXDR('base64'), Address.fromString(token).toScVal().toXDR('base64'), '*']],
    },
    {
      type: 'contract',
      contractIds: [launchpad],
      topics: [[xdr.ScVal.scvSymbol('swap').toXDR('base64'), Address.fromString(token).toScVal().toXDR('base64'), '*']],
    },
  ];
  const out = [];
  for (let from = startLedger; from <= endLedger; from += EVENTS_CHUNK) {
    const end = Math.min(from + EVENTS_CHUNK - 1, endLedger);
    let cursor;
    for (let page = 0; page < 10; page++) {
      const res = cursor ? await server.getEvents({ filters, cursor, limit: 100 }) : await server.getEvents({ startLedger: from, endLedger: end + 1, filters, limit: 100 });
      for (const ev of res.events ?? []) {
        if (ev.ledger > end) continue;
        try {
          const v = scValToNative(ev.value);
          out.push({
            ledger: ev.ledger,
            at: Date.parse(ev.ledgerClosedAt),
            hash: ev.txHash,
            trader: String(scValToNative(ev.topic[2])),
            buy: Boolean(v.buy),
            amount: BigInt(v.amount),
            tokens: BigInt(v.tokens),
            creatorFee: BigInt(v.dev_fee),
            quoteReserve: BigInt(v.quote_reserve),
            tokenReserve: BigInt(v.token_reserve),
            // swap events are trades on a STEQ DEX pair (price = quoteReserve / tokenReserve, no virtual reserve)
            dex: String(scValToNative(ev.topic[0])) === 'swap',
            quote: v.quote ? String(v.quote) : null,
          });
        } catch {
          // an event we cannot decode is skipped, never guessed
        }
      }
      if (!res.events || res.events.length < 100) break;
      cursor = res.cursor;
    }
  }
  return out.sort((a, b) => a.ledger - b.ledger);
}

/**
 * Every address a launch token moved from or to between two ledgers, read from its
 * `transfer` and `burn` events. Launch tokens keep no list of holders, so this is
 * how holders are found; their balances are then read with launchHolderBalances.
 */
export async function launchTokenAddresses(server, token, { startLedger, endLedger }) {
  const filters = [
    { type: 'contract', contractIds: [token], topics: [[xdr.ScVal.scvSymbol('transfer').toXDR('base64'), '*', '*']] },
    { type: 'contract', contractIds: [token], topics: [[xdr.ScVal.scvSymbol('burn').toXDR('base64'), '*']] },
  ];
  const out = new Set();
  for (let from = startLedger; from <= endLedger; from += EVENTS_CHUNK) {
    const end = Math.min(from + EVENTS_CHUNK - 1, endLedger);
    let cursor;
    for (let page = 0; page < 50; page++) {
      const res = cursor ? await server.getEvents({ filters, cursor, limit: 100 }) : await server.getEvents({ startLedger: from, endLedger: end + 1, filters, limit: 100 });
      for (const ev of res.events ?? []) {
        if (ev.ledger > end) continue;
        for (const t of ev.topic.slice(1)) {
          try {
            out.add(String(scValToNative(t)));
          } catch {
            // a topic we cannot decode is skipped
          }
        }
      }
      if (!res.events || res.events.length < 100) break;
      cursor = res.cursor;
    }
  }
  return [...out];
}

/** Balances of many holders of one launch token, read straight from the ledger (100 per request): { address: bigint }. */
export async function launchHolderBalances(server, token, holders) {
  const keys = holders.map((h) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(token).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Balance'), Address.fromString(h).toScVal()]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const found = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    const res = await server.getLedgerEntries(...keys.slice(i, i + 100));
    for (const e of res.entries ?? []) found.set(e.key.toXdr('base64'), e.val);
  }
  const out = {};
  holders.forEach((h, i) => {
    const val = found.get(keys[i].toXdr('base64'));
    out[h] = val ? BigInt(scValToNative(val.contractData.val)) : 0n;
  });
  return out;
}

// ---------- launch logos (stored by the launchpad) ----------

export const LAUNCH_LOGO_MAX_BYTES = 8_192;

/** Host function for launchpad.set_logo(token, image): a token launched without a logo, by its dev, once. */
export function launchLogoCall(lp, token, image) {
  return nftCall(lp, 'set_logo', [Address.fromString(token).toScVal(), nativeToScVal(image, { type: 'bytes' })]);
}

/** Logos of many tokens in one ledger read: { token: Uint8Array | null }. Expired logos read as null. */
export async function launchLogos(server, lp, tokens) {
  const keys = tokens.map((t) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(lp).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Logo'), Address.fromString(t).toScVal()]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const found = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    const res = await server.getLedgerEntries(...keys.slice(i, i + 100));
    for (const e of res.entries ?? []) found.set(e.key.toXdr('base64'), e.val);
  }
  const out = {};
  tokens.forEach((t, i) => {
    const val = found.get(keys[i].toXdr('base64'));
    out[t] = val ? new Uint8Array(scValToNative(val.contractData.val)) : null;
  });
  return out;
}

/** The image type from its first bytes, for a data: URI, or null if it is not one we show. */
export function logoMime(b) {
  if (b.length > 3 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 2 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 2 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length > 11 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
