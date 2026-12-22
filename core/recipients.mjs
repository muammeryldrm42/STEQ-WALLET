// What lives at a contract address, looked up before anything is sent there.
//
// On Stellar a token can be sent to any contract (C... address). A smart wallet can spend it again; most
// other contracts have no way to, and money sent to a token's own contract is the classic way to lose it.
// The ledger tells them apart: a wallet's code has the function `__check_auth`, which is how it signs.
import { Address, xdr } from '@stellar/stellar-sdk';

/** The functions a contract offers, from the export section of its code. */
export function wasmExports(code) {
  const names = [];
  let i = 8; // after the magic number and the version
  const number = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = code[i++];
      value |= (byte & 127) << shift;
      if (!(byte & 128)) return value >>> 0;
    }
  };
  while (i < code.length) {
    const section = code[i++];
    const size = number();
    if (section !== 7) {
      i += size;
      continue;
    }
    for (let left = number(); left > 0; left--) {
      const length = number();
      names.push(new TextDecoder().decode(code.subarray(i, i + length)));
      i += length + 1; // the name, then what kind of thing it is
      number(); // its index
    }
    break;
  }
  return names;
}

const kinds = new Map(); // a contract's kind, once found, for this session

/** 'wallet' (can spend what it receives), 'token', 'contract' (anything else) or 'none' (nothing there). */
export async function contractKind(server, address) {
  if (kinds.has(address)) return kinds.get(address);
  const instance = await server.getLedgerEntries(
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(address).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const executable = instance.entries?.[0]?.val.contractData.val.instance?.executable;
  if (!executable) return 'none';
  let kind = 'token'; // a Stellar Asset Contract has no code of its own
  if (executable.type === 'contractExecutableWasm') {
    const found = await server.getLedgerEntries(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.wasmHash })));
    const code = found.entries?.[0]?.val.contractCode.code;
    const offers = new Set(code ? wasmExports(Uint8Array.from(code)) : []);
    kind = offers.has('__check_auth') ? 'wallet' : ['transfer', 'balance', 'decimals'].every((f) => offers.has(f)) ? 'token' : 'contract';
  }
  kinds.set(address, kind);
  return kind;
}

/**
 * Checks a contract address as a recipient. Throws where money can never come back from: a token's own
 * contract, or one in `known` (address -> name). Returns a warning for any other contract that is not a
 * wallet, or null when it is one.
 */
export async function checkContract(server, network, address, known) {
  const name = known.get(address);
  const kind = name ? 'token' : await contractKind(server, address);
  if (kind === 'token') throw new Error(`this is ${name ?? "a token's own contract"}, not a wallet. What is sent there cannot be sent back, so STEQ stopped it`);
  if (kind === 'none') return `There is no contract at this address on ${network}. Only continue if you know it is a wallet that is still to be created: otherwise nobody can reach what you send there.`;
  if (kind === 'contract') return 'Danger: this address is a contract, and not a wallet. Most contracts have no way to give back what is sent to them. Only continue if its makers told you to send to this address.';
  return null;
}
