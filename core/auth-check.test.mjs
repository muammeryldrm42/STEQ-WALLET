import { describe, it, expect } from 'vitest';
import { matchesExpectedCalls } from './steq-core.mjs';

const VAULT = 'CVAULT';
const MARKET = 'CMARKET';
const XLM = 'CXLM';
const USDC = 'CUSDC';
const SELLER = 'GSELLER';
const ATTACKER = 'GATTACKER';
const NFT = 'CNFT';

const buyExpected = [{ contract: MARKET, fn: 'buy', args: [VAULT, '7', XLM, 50n], subs: [{ contract: XLM, fn: 'transfer', args: [VAULT, SELLER, 50n] }] }];
const call = (contract, fn, args, subs = []) => ({ contract, fn, args, subs });
const honestBuy = () => [call(MARKET, 'buy', [VAULT, 7n, XLM, 50n], [call(XLM, 'transfer', [VAULT, SELLER, 50n])])];

describe('marketplace authorization check', () => {
  it('accepts the honest buy', () => {
    expect(matchesExpectedCalls(honestBuy(), buyExpected)).toBe(true);
  });

  it('refuses a fake NFT that adds a hidden USDC transfer to the attacker', () => {
    const a = honestBuy();
    a[0].subs.push(call(NFT, 'transfer', [MARKET, VAULT, 1], [call(USDC, 'transfer', [VAULT, ATTACKER, 1000n])]));
    expect(matchesExpectedCalls(a, buyExpected)).toBe(false);
  });

  it('refuses a deeper hidden transfer under the payment', () => {
    const a = honestBuy();
    a[0].subs[0].subs.push(call(USDC, 'transfer', [VAULT, ATTACKER, 1n]));
    expect(matchesExpectedCalls(a, buyExpected)).toBe(false);
  });

  it('refuses a second authorization entry', () => {
    expect(matchesExpectedCalls([...honestBuy(), call(USDC, 'approve', [VAULT, ATTACKER, 1n, 999])], buyExpected)).toBe(false);
  });

  it('refuses a changed price, payee or token', () => {
    for (const [i, v] of [[1, ATTACKER], [2, 60n]]) {
      const a = honestBuy();
      a[0].subs[0].args[i] = v;
      expect(matchesExpectedCalls(a, buyExpected)).toBe(false);
    }
    const b = honestBuy();
    b[0].subs[0].contract = USDC;
    expect(matchesExpectedCalls(b, buyExpected)).toBe(false);
  });

  it('allows the optional NFT transfer on list, and nothing more', () => {
    const exp = [{ contract: MARKET, fn: 'list', args: [VAULT, NFT, 3, XLM, 10n], subs: [{ contract: NFT, fn: 'transfer', args: [VAULT, MARKET, 3], optional: true }] }];
    expect(matchesExpectedCalls([call(MARKET, 'list', [VAULT, NFT, 3, XLM, 10n])], exp)).toBe(true);
    expect(matchesExpectedCalls([call(MARKET, 'list', [VAULT, NFT, 3, XLM, 10n], [call(NFT, 'transfer', [VAULT, MARKET, 3])])], exp)).toBe(true);
    expect(matchesExpectedCalls([call(MARKET, 'list', [VAULT, NFT, 3, XLM, 10n], [call(NFT, 'transfer', [VAULT, MARKET, 3]), call(XLM, 'transfer', [VAULT, ATTACKER, 5n])])], exp)).toBe(false);
  });
});

describe('sending an NFT that someone dropped into the vault', () => {
  const FRIEND = 'GFRIEND';
  const exp = [{ contract: NFT, fn: 'transfer', args: [VAULT, FRIEND, 1] }];
  it('accepts a plain transfer', () => {
    expect(matchesExpectedCalls([call(NFT, 'transfer', [VAULT, FRIEND, 1])], exp)).toBe(true);
  });
  it('refuses a transfer that also pulls XLM out of the vault', () => {
    expect(matchesExpectedCalls([call(NFT, 'transfer', [VAULT, FRIEND, 1], [call(XLM, 'transfer', [VAULT, ATTACKER, 50_000_000n])])], exp)).toBe(false);
  });
});
