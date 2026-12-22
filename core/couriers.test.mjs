import { describe, expect, it } from 'vitest';
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { COURIER_WINDOW, latestCourier, readCouriers, rotatedTo, spareXlm } from './couriers.mjs';

const XLM = 10_000_000n;
const LEFT = XLM + 999_900n; // the 1 XLM reserve plus what a rotation leaves, its 100 stroop fee taken
/** A courier as readCouriers returns it: created in ledger `born`, last transaction sent in ledger `sent`. */
const c = (index, balance, born, sent = 0, subEntries = 0) => ({ index, address: `G${index}`, balance, subEntries, createdIn: born, lastSentIn: sent });

describe('finding the courier in use from the ledger', () => {
  it('follows every rotation, however many there were', () => {
    const chain = Array.from({ length: 30 }, (_, i) => c(i, i === 29 ? 5n * XLM : LEFT, 100 + i, i === 29 ? 0 : 101 + i));
    expect(latestCourier(chain, 0)).toBe(29);
    expect(latestCourier(chain, 12)).toBe(29);
    expect(latestCourier(chain, 29)).toBe(29);
  });

  it('is not misled by money that reaches an old courier later', () => {
    const list = [c(0, 60n * XLM, 100, 110), c(1, LEFT, 110, 120), c(2, 3n * XLM, 120, 130)];
    expect(latestCourier(list, 0)).toBe(2);
  });

  it('still finds the way after an old courier was emptied again, dust included', () => {
    const list = [c(0, LEFT, 100, 500), c(1, LEFT + 1_000n, 110, 510), c(2, 3n * XLM, 120, 130)];
    expect(latestCourier(list, 0)).toBe(2);
  });

  it('follows a rotation into an account that already existed', () => {
    expect(rotatedTo(c(0, LEFT, 100, 300), c(1, 20n * XLM, 150, 280))).toBe(true);
  });

  it('counts the reserve of trustlines', () => {
    const emptied = c(0, LEFT + XLM / 2n, 100, 300, 1);
    expect(spareXlm(emptied)).toBe(0n);
    expect(rotatedTo(emptied, c(1, 20n * XLM, 150))).toBe(true);
  });

  it('starts from the first account there is when the current one is not on the ledger', () => {
    expect(latestCourier([c(1, 9n * XLM, 100, 200)], 0)).toBe(1);
    expect(latestCourier([c(1, 9n * XLM, 100, 200)], 0, false)).toBe(0);
    expect(latestCourier([], 0)).toBe(0);
  });
});

describe('words that come from another wallet', () => {
  it('stays with the first account while it is in use, whatever the others hold', () => {
    const list = [c(0, 90n * XLM, 100, 300), c(1, 500n * XLM, 150, 280), c(2, 40n * XLM, 160)];
    expect(latestCourier(list, 0)).toBe(0);
  });

  it('does not take an account that only ran low for one that was left behind', () => {
    const low = c(0, XLM + 400_000n, 100, 300);
    expect(latestCourier([low, c(1, 500n * XLM, 150, 280)], 0)).toBe(0);
  });

  it('without a vault, only leaves the first account once it is empty', () => {
    const opened = c(1, 5n * XLM, 300);
    expect(latestCourier([c(0, 90n * XLM, 100, 300), opened], 0, false)).toBe(0); // its last payment opened the second account
    expect(latestCourier([c(0, LEFT, 100, 300), opened], 0, false)).toBe(1);
  });

  it('never goes back to an earlier number', () => {
    const list = [c(0, 90n * XLM, 100, 110), c(1, LEFT, 110, 0)];
    expect(latestCourier(list, 1)).toBe(1);
  });
});

describe('reading couriers', () => {
  const entry = (address, { balance, born, sentCount = 0n, seqLedger }) => {
    const none = { ext: { type: 'v0' } };
    const ext = seqLedger ? { v1: { ext: { v2: { ext: { v3: { seqLedger } } } } } } : none;
    const accountId = Keypair.fromPublicKey(address).xdrAccountId();
    return { key: xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })), val: { account: { balance, seqNum: (BigInt(born) << 32n) + sentCount, numSubEntries: 0, ext } } };
  };

  it('asks once for a whole window and keeps the numbers of the ones that exist', async () => {
    const addresses = Array.from({ length: COURIER_WINDOW }, () => Keypair.random().publicKey());
    const asked = [];
    const server = {
      getLedgerEntries: async (...keys) => {
        asked.push(keys.length);
        // a node answers in any order, with the missing ones left out
        return { entries: [entry(addresses[3], { balance: 7n * XLM, born: 220 }), entry(addresses[0], { balance: LEFT, born: 200, sentCount: 4n, seqLedger: 220 })] };
      },
    };
    const found = await readCouriers(server, addresses, 40);
    expect(asked).toEqual([COURIER_WINDOW]);
    expect(found).toEqual([
      { index: 40, address: addresses[0], balance: LEFT, subEntries: 0, createdIn: 200, lastSentIn: 220 },
      { index: 43, address: addresses[3], balance: 7n * XLM, subEntries: 0, createdIn: 220, lastSentIn: 0 },
    ]);
    expect(latestCourier(found, 40)).toBe(43);
  });

  it('passes a failed answer on instead of reporting no couriers', async () => {
    const server = { getLedgerEntries: async () => Promise.reject(new Error('busy')) };
    await expect(readCouriers(server, [Keypair.random().publicKey()])).rejects.toThrow('busy');
  });
});
