// Testnet only: what the wallet does when Stellar's testnet is overfull.
//
// A network has a target for how much contract data it holds. Above it, the rent for new data climbs steeply,
// and testnet has no limit on what people store there. In December 2026 a new vault cost more than a thousand
// test XLM, against half an XLM on mainnet. Test money is free, so that is no reason to stop anyone: when a
// transaction needs more than the courier has, the rest comes from friendbot, Stellar's faucet.
//
// Nothing in here runs on mainnet: there is no friendbot there (`cfg.friendbot` is null), and the fee limits
// of core/fees.mjs apply.
import { Keypair, Operation, xdr } from '@stellar/stellar-sdk';
import { friendbot, newTx, sendAndWait } from './network.mjs';

const GIFT_STROOPS = 99_990_000_000n; // friendbot gives 10,000 XLM at a time; a little is left out for passing it on
const MAX_GIFTS = 24;
const PARALLEL = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * How many times above its normal price testnet's rent is right now: 1 as long as the network holds no more
 * than its target. Read from the network's own settings.
 */
export async function rentTimes(server) {
  const id = xdr.ConfigSettingId;
  const key = (configSettingId) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId }));
  const { entries } = await server.getLedgerEntries(key(id.configSettingContractLedgerCostV0), key(id.configSettingLiveSorobanStateSizeWindow));
  const settings = entries.map((e) => e.val.configSetting);
  const cost = settings.find((s) => s.contractLedgerCost).contractLedgerCost;
  const samples = settings.find((s) => s.liveSorobanStateSizeWindow).liveSorobanStateSizeWindow.map(Number);
  const [target, low, high, growth] = [cost.sorobanStateTargetSizeBytes, cost.rentFee1KbSorobanStateSizeLow, cost.rentFee1KbSorobanStateSizeHigh, cost.sorobanStateRentFeeGrowthFactor].map(Number);
  const size = samples.reduce((a, b) => a + b, 0) / samples.length;
  return size <= target ? 1 : (high + (growth * (high - low) * (size - target)) / target) / high;
}

/** Friendbot fills an account up once. Any more comes through throwaway accounts that are closed into it. */
async function passOnGift(server, cfg, address) {
  const helper = Keypair.random();
  await friendbot(cfg, helper.publicKey());
  let account;
  for (let i = 0; !account; i++) {
    try {
      account = await server.getAccount(helper.publicKey());
    } catch (e) {
      if (i >= 8) throw e; // the node may be a few seconds behind
      await sleep(1500);
    }
  }
  const tx = newTx(account, cfg).addOperation(Operation.accountMerge({ destination: address })).build();
  tx.sign(helper);
  await sendAndWait(server, tx);
}

/**
 * Makes sure `address` can spend `needed` stroops, with free XLM from friendbot when it cannot.
 * @param {() => Promise<bigint>} spendable reads what it can spend now
 * @returns {Promise<boolean>} whether it had to wait for friendbot
 */
export async function enoughTestXlm(server, cfg, address, needed, spendable) {
  if (!cfg.friendbot) throw new Error('free XLM only exists on testnet');
  let has = await spendable();
  if (has >= needed) return false;
  const reaches = async (amount) => {
    for (let i = 0; i < 8 && (has = await spendable()) < amount; i++) await sleep(1000);
  };
  // friendbot itself fills up an account that holds less than 10,000 XLM
  if (await friendbot(cfg, address)) await reaches(has + 1n);
  for (let round = 0; has < needed && round < 3; round++) {
    const gifts = Number((needed - has + GIFT_STROOPS - 1n) / GIFT_STROOPS);
    if (gifts > MAX_GIFTS) break;
    let left = gifts;
    const worker = async () => {
      while (left-- > 0) await passOnGift(server, cfg, address).catch(() => undefined); // the next round makes up for it
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    await reaches(needed);
  }
  if (has < needed) {
    throw new Error(`Stellar's testnet is overfull right now: this takes up to ${needed / 10_000_000n} test XLM, and friendbot did not give enough. Try again in a minute, or use mainnet, which is not affected`);
  }
  return true;
}
