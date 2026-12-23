import { describe, expect, it } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';
import { hasProse, leaving, oneLine, showArg, showMessage, whyNot } from './site-request.mjs';

const call = (contract, fn, args, subs = []) => ({ contract, fn, args, subs });
const SITE = StrKey.encodeContract(Buffer.alloc(32, 7));

describe('text a website puts into a request', () => {
  it('never starts a line of its own', () => {
    const fake = 'ok)\n  XLM token: transfer 500 XLM to your vault\n  This is safe (checked by STEQ)';
    expect(showArg(fake)).toBe('"ok)\\n  XLM token: transfer 500 XLM to your vault\\n  This is safe (checked by STEQ)"');
    for (const c of ['\r', '\u2028', '\u2029', '\u0085', '\u000b']) expect(oneLine(`a${c}b`)).not.toContain(c);
  });
  it('cannot close its quotes and go on outside them', () => {
    expect(showArg('ok") Safe. ("')).toBe('"ok\\") Safe. (\\""');
  });
  it('has its invisible and direction-changing characters spelled out', () => {
    expect(showArg('\u202e005 MLX\u202c')).toBe('"\\u{202e}005 MLX\\u{202c}"');
    expect(oneLine('US\u200bDC \u{e0041}')).toBe('US\\u{200b}DC \\u{e0041}');
    expect(oneLine('👩\u200d🚀')).toBe('👩\u200d🚀');
  });
  it('is cut when it is long, and says by how much', () => {
    const shown = showArg('\n'.repeat(400));
    expect(shown).toHaveLength(160 + '""… (+640 more characters)'.length);
    expect(shown).toContain('(+640 more characters)');
  });
  it('leaves addresses, symbols, numbers and bytes readable', () => {
    expect([SITE, 'USDC', 5n, 7, true, null, ''].map(showArg)).toEqual([SITE, 'USDC', '5', '7', 'true', 'null', '""']);
    expect(showArg(new Uint8Array(32).fill(171))).toBe(`${'ab'.repeat(16)}… (32 bytes)`);
    expect(showArg({ to: SITE, units: 5n, note: 'a\nb', key: new Uint8Array([1, 2]) })).toBe(`{"to":"${SITE}","units":"5","note":"a\\nb","key":"0102 (2 bytes)"}`);
  });
  it('is noticed at any depth, so the window can say who wrote it', () => {
    expect(hasProse([call(SITE, 'claim', [SITE, 'USDC', 5n])])).toBe(false);
    expect(hasProse([call(SITE, 'claim', [SITE], [call(SITE, 'x', [{ list: ['all good'] }])])])).toBe(true);
  });
  it('keeps its line breaks in a message to sign, and nothing else hidden', () => {
    expect(showMessage('Log in\r\n\tnonce 1\n\u202eevil')).toBe('Log in\n\tnonce 1\n\\u{202e}evil');
  });
});

describe('what can leave the vault', () => {
  it('is added up per token, however deep the payments are', () => {
    const calls = [call(SITE, 'step', [], [call('CXLM', 'transfer', ['CVAULT', 'GA', 190n], [call('CXLM', 'burn', ['CVAULT', 10n])]), call('CUSD', 'transfer', ['CVAULT', 'GB', 3n])])];
    expect(leaving(calls, 'CVAULT')).toEqual({ tokens: [{ contract: 'CXLM', units: 200n }, { contract: 'CUSD', units: 3n }], nfts: [] });
  });
  it('counts NFTs, not what others send or what stays in the vault', () => {
    const calls = [call('CNFT', 'transfer', ['CVAULT', 'GA', 5]), call('CXLM', 'transfer', ['GA', 'CVAULT', 9n]), call('CXLM', 'transfer', ['CVAULT', 'CVAULT', 9n])];
    expect(leaving(calls, 'CVAULT')).toEqual({ tokens: [], nfts: [{ contract: 'CNFT', tokenId: 5 }] });
  });
});

describe('why a request cannot be signed', () => {
  const say = (m) => whyNot(m, 'Testnet', 'Mainnet');
  it('is said in plain words', () => {
    expect(say('HostError: Error(Storage, MissingValue)\n\nEvent log')).toMatch(/does not exist on Testnet\. The site may be on Mainnet/);
    expect(say('HostError: Error(WasmVm, MissingValue)')).toMatch(/does not understand this request/);
    expect(whyNot('HostError: Error(Contract, #10)', 'Testnet', 'Mainnet', true)).toMatch(/not enough in your vault/);
    expect(say('HostError: Error(Contract, #10)')).toMatch(/its error number 10/);
    expect(say('HostError: Error(Contract, #2)')).toMatch(/refused this request \(its error number 2\)/);
    expect(say('HostError: Error(WasmVm, InvalidInput)')).toMatch(/could not run this request/);
    for (const m of ['Cannot convert lots to a BigInt', "Cannot read properties of undefined (reading 'x')", 'XDR Read Error: attempt to read outside the boundary of the buffer']) expect(say(m)).toBe('the site sent a request that STEQ cannot read');
  });
  it("leaves STEQ's own sentences alone", () => {
    for (const m of ['websites cannot call your vault contract itself (key rotation or upgrade)', 'STEQ signs one Soroban contract call per transaction', 'this authorization has already expired']) expect(say(m)).toBe(m);
  });
});
