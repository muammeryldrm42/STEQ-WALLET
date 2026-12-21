import { describe, expect, it } from 'vitest';
import { Address, Account, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { courierAuthCalls } from './wallet.mjs';
import { matchesExpectedCalls } from './steq-core.mjs';

const id = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
const courier = Keypair.random().publicKey();
const [nft, vault, xlm, thief] = [id(1), id(2), id(3), id(4)];
const call = (contract, fn, args, subs = []) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args }),
    ),
    subInvocations: subs,
  });
const entry = (root) => new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: root });
const addr = (a) => Address.fromString(a).toScVal();
const transfer = (subs) => call(nft, 'transfer', [addr(courier), addr(vault), xdr.ScVal.scvU32(7)], subs);
const steal = () => call(xlm, 'transfer', [addr(courier), addr(thief), nativeToScVal(50_000_000n, { type: 'i128' })]);
const expected = [{ contract: nft, fn: 'transfer', args: [courier, vault, 7] }];
/** Reads the entries back from a built transaction, as the wallet does before signing. */
const asSigned = (entries) => {
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({ contractAddress: Address.fromString(nft).toScAddress(), functionName: 'transfer', args: [] }),
  );
  const tx = new TransactionBuilder(new Account(courier, '1'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeHostFunction({ func, auth: entries }))
    .setTimeout(30)
    .build();
  return courierAuthCalls(tx.operations[0].auth);
};

describe('moving an NFT off the courier', () => {
  it('accepts exactly the one transfer', () => {
    expect(matchesExpectedCalls(asSigned([entry(transfer())]), expected)).toBe(true);
  });
  it('refuses a payment hidden inside the transfer', () => {
    expect(matchesExpectedCalls(asSigned([entry(transfer([steal()]))]), expected)).toBe(false);
  });
  it('refuses a payment asked for next to the transfer', () => {
    expect(matchesExpectedCalls(asSigned([entry(transfer()), entry(steal())]), expected)).toBe(false);
  });
});
