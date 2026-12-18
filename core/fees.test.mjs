import { describe, it, expect } from 'vitest';
import { Account, Keypair, Networks, Operation, Asset } from '@stellar/stellar-sdk';
import { INCLUSION_FEE_STROOPS, marginResourceFee, maxNetworkFee, FeeTooHighError, fmtXlm } from './fees.mjs';
import { newTx } from './network.mjs';

describe('fee policy', () => {
  it('the preview maximum equals what a transaction built with the margin declares', () => {
    for (const r of [0n, 20_000n, 2_690_800n, 5_268_451n]) {
      // a transaction's fee field = inclusion bid + declared resource fee
      expect(maxNetworkFee(r)).toBe(INCLUSION_FEE_STROOPS + marginResourceFee(r));
    }
    expect(maxNetworkFee(20_000n)).toBe(48_000n);
  });
  it('every transaction bids the same inclusion fee', () => {
    const tx = newTx(new Account(Keypair.random().publicKey(), '1'), { passphrase: Networks.TESTNET })
      .addOperation(Operation.changeTrust({ asset: new Asset('USDC', Keypair.random().publicKey()) }))
      .build();
    expect(BigInt(tx.fee)).toBe(INCLUSION_FEE_STROOPS);
  });
  it('refuses negative resource fees', () => {
    expect(() => marginResourceFee(-1n)).toThrow();
  });
  it('says how much the fee went up', () => {
    const e = new FeeTooHighError(60_000n, 48_000n);
    expect(e.message).toContain('0.0060000');
    expect(e.message).toContain('0.0048000');
    expect(fmtXlm(1n)).toBe('0.0000001');
  });
});
