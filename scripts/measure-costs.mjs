// Measures what the post-quantum vault costs on mainnet, from real transactions
// recorded in deployments/*.json, and compares a vault transfer with the same
// transfer authorized by an ordinary Ed25519 account (simulated, nothing sent).
//
//   npm run measure:costs        (writes deployments/mainnet-costs.json)
//
// Per transaction: the fee actually charged (Horizon) and the CPU instructions,
// ledger reads/writes and footprint the transaction declared (its Soroban data, taken
// from simulation when it was built, so it tracks what the call needs).
import { readFileSync, writeFileSync } from 'node:fs';
import { Account, Address, Keypair, Operation, TransactionBuilder, nativeToScVal, Asset } from '@stellar/stellar-sdk';
import { connect } from '../core/network.mjs';

const { server, cfg } = await connect('mainnet');
const HORIZON = 'https://horizon.stellar.org';
const rec = (f) => JSON.parse(readFileSync(`deployments/${f}`, 'utf8')).tx;

const ROWS = [
  ['Deploy a vault (factory call, 2,592-byte ML-DSA-87 key stored)', 'mainnet-smoke.json', 'deploy_vault'],
  ['XLM transfer out of the vault (ML-DSA-87 signed)', 'mainnet-smoke.json', 'ml_dsa_transfer'],
  ['Swap on Soroswap (vault signs, 1 hop)', 'mainnet-smoke.json', 'swap_xlm_usdc'],
  ['Swap on Aquarius (vault signs, XLM → USDC → ETH)', 'mainnet-crypto-smoke.json', 'crypto_xlm_eth'],
  ['Swap on SushiSwap v3 (vault signs)', 'mainnet-sushi-smoke.json', 'sushi_xlm_usdc'],
  ['Swap on Curve (vault signs)', 'mainnet-curve-smoke.json', 'curve_usdc_usdt0'],
  ['NFT transfer out of the vault (ML-DSA-87 signed)', 'mainnet-nft-smoke.json', 'nft_transfer'],
];

async function horizonTx(hash) {
  const r = await fetch(`${HORIZON}/transactions/${hash}`);
  if (!r.ok) throw new Error(`horizon ${r.status} for ${hash}`);
  return r.json();
}

function resourcesOf(envelopeB64) {
  const tx = TransactionBuilder.fromXDR(envelopeB64, cfg.passphrase);
  const inner = tx.innerTransaction ?? tx;
  const env = inner.toEnvelope();
  const sd = env.v1.tx.ext.sorobanData;
  const res = sd.resources;
  return {
    instructions: Number(res.instructions),
    diskReadBytes: Number(res.diskReadBytes),
    writeBytes: Number(res.writeBytes),
    footprintEntries: res.footprint.readOnly.length + res.footprint.readWrite.length,
    resourceFeeXlm: Number(sd.resourceFee) / 1e7,
  };
}

// CPU instructions the transaction actually used, from the RPC's diagnostic
// core_metrics event. Courier submissions declare 20% more than simulated (headroom
// for pool state that moves), so the declared figure overstates the real cost.
async function cpuUsed(hash) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash, xdrFormat: 'json' } });
  const r = await fetch([].concat(cfg.rpc ?? 'https://mainnet.sorobanrpc.com')[0], { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then((x) => x.json());
  for (const e of r.result?.diagnosticEventsJson ?? []) {
    const t = e.event?.body?.v0?.topics ?? [];
    if (t[0]?.symbol === 'core_metrics' && t[1]?.symbol === 'cpu_insn') return Number(e.event.body.v0.data.u64);
  }
  return null;
}

const rows = [];
for (const [label, file, key] of ROWS) {
  const hash = rec(file)[key];
  const h = await horizonTx(hash);
  const r = resourcesOf(h.envelope_xdr);
  const used = await cpuUsed(hash);
  rows.push({ label, hash, feeXlm: Number(h.fee_charged) / 1e7, ...r, instructionsUsed: used });
  console.log(`${label}: ${Number(h.fee_charged) / 1e7} XLM, ${(used ?? r.instructions).toLocaleString('en-US')} instructions${used ? ' used' : ' declared'}`);
}

// Baseline: the same 1 XLM SAC transfer, authorized by a plain Ed25519 account
// (its own signature, no custom account). Simulated against the live ledger.
const xlm = Asset.native().contractId(cfg.passphrase);
const from = 'GDW5XLKAARS4DJA6ZT323ZFWCBOZJP7YF3T7IAOQQRWLJVVCZUPC6SUJ'; // a funded mainnet account (the test courier)
const acct = await server.getAccount(from);
const op = Operation.invokeContractFunction({
  contract: xlm,
  function: 'transfer',
  args: [Address.fromString(from).toScVal(), Address.fromString(Keypair.random().publicKey()).toScVal(), nativeToScVal(10_000_000n, { type: 'i128' })],
});
const baseTx = new TransactionBuilder(new Account(from, acct.sequenceNumber()), { fee: '100', networkPassphrase: cfg.passphrase }).addOperation(op).setTimeout(60).build();
const sim = await server.simulateTransaction(baseTx);
if (sim.error) throw new Error(sim.error);
const baseline = {
  label: 'Same XLM transfer from an Ed25519 account (simulated)',
  instructions: Number(sim.transactionData.build().resources.instructions),
  feeXlm: (Number(sim.minResourceFee) + 100) / 1e7,
};
console.log(`${baseline.label}: ~${baseline.feeXlm} XLM, ${baseline.instructions.toLocaleString('en-US')} instructions`);

const out = { network: 'mainnet', at: new Date().toISOString(), rows, baseline, classicPaymentFeeXlm: 0.00001 };
writeFileSync('deployments/mainnet-costs.json', JSON.stringify(out, null, 2) + '\n');
console.log('\nSaved deployments/mainnet-costs.json');
