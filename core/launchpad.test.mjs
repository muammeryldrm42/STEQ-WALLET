import { describe, it, expect } from 'vitest';
import {
  LAUNCH_SUPPLY,
  LAUNCH_GRAD_MULT,
  LAUNCH_QUOTES,
  launchPrice,
  launchMcap,
  launchBonded,
  launchLiquidity,
  launchAddLiquidity,
  launchRemoveLiquidity,
  launchQuoteOf,
} from './wallet.mjs';

// A fresh curve: a $3,200 virtual reserve (in a quote worth $1, 7 decimals) against the whole supply.
const V = 3_200n * 10_000_000n;
const curve = (real = 0n, extra = {}) => {
  // tokens left on the curve after `real` quote came in (x*y=k on the virtual + real reserve)
  const k = V * LAUNCH_SUPPLY;
  const tokenReserve = k / (V + real);
  return { virtualReserve: V, quoteReserve: real, tokenReserve, graduated: false, pair: null, supply: LAUNCH_SUPPLY, ...extra };
};
const pair = (tokenReserve, quoteReserve, shares) => ({ tokenReserve, quoteReserve, shares });

describe('launchpad pricing', () => {
  it('a new token is worth $3,200', () => {
    expect(launchMcap(curve())).toBeCloseTo(3200, 6);
  });

  it('the price rises as quote comes in, and is 16 times the start at the graduation line', () => {
    const start = launchPrice(curve());
    const mid = launchPrice(curve(V));
    const line = launchPrice(curve(V * LAUNCH_GRAD_MULT));
    expect(mid).toBeGreaterThan(start);
    expect(line / start).toBeCloseTo(16, 6);
  });

  it('after graduation the price comes from the pair and the burned supply is gone', () => {
    const p = curve(V * LAUNCH_GRAD_MULT, { graduated: true });
    const real = p.quoteReserve;
    const toPair = (real * p.tokenReserve) / (V + real);
    p.pair = pair(toPair, real, 1n);
    p.supply = LAUNCH_SUPPLY - (p.tokenReserve - toPair);
    // the pair keeps the curve's price
    expect(launchPrice(p) / launchPrice(curve(V * LAUNCH_GRAD_MULT))).toBeCloseTo(1, 6);
    // about $48K of market value, not $51.2K, because the leftover tokens are burned
    expect(launchMcap(p)).toBeCloseTo(48_000, -2);
    // 18.75% of the supply goes to the pair, 6.25% is burned
    expect(Number(toPair) / Number(LAUNCH_SUPPLY)).toBeCloseTo(0.1875, 6);
    expect(Number(LAUNCH_SUPPLY - p.supply) / Number(LAUNCH_SUPPLY)).toBeCloseTo(0.0625, 6);
  });
});

describe('bonded share', () => {
  it('goes from 0 to 1 on the curve and stays at 1 once graduated', () => {
    expect(launchBonded(curve())).toBe(0);
    expect(launchBonded(curve(V))).toBeCloseTo(1 / 3, 9);
    expect(launchBonded(curve(V * LAUNCH_GRAD_MULT))).toBe(1);
    expect(launchBonded(curve(V * 10n))).toBe(1);
    expect(launchBonded(curve(0n, { graduated: true }))).toBe(1);
  });

  it('is 0 for a pool with no virtual reserve', () => {
    expect(launchBonded({ virtualReserve: 0n, quoteReserve: 5n, graduated: false })).toBe(0);
  });
});

describe('liquidity', () => {
  it('is the real quote on the curve and the pair quote after graduation', () => {
    expect(launchLiquidity(curve(123n))).toBe(123n);
    expect(launchLiquidity(curve(123n, { graduated: true, pair: pair(1n, 456n, 1n) }))).toBe(456n);
  });

  it('adding takes the pair ratio from whichever side runs out first, rounding in the pool\'s favour', () => {
    const pr = pair(1_000_000n, 3_000n, 10_000n);
    // quote is the limit
    const a = launchAddLiquidity(pr, 1_000_000n, 300n);
    expect(a.quote).toBe(300n);
    expect(a.token).toBe(100_000n);
    expect(a.shares).toBe(1_000n);
    // token is the limit; the quote needed is rounded up
    const b = launchAddLiquidity(pr, 1_001n, 1_000_000n);
    expect(b.token).toBe(1_001n);
    expect(b.quote).toBe(4n); // 3.003 rounded up
    expect(b.shares).toBe(10n); // shares rounded down
  });

  it('adding never makes more shares than either side is worth', () => {
    let seed = 7n;
    const rnd = (m) => ((seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n)) % m) + 1n;
    for (let i = 0; i < 500; i++) {
      const pr = pair(rnd(10n ** 15n), rnd(10n ** 12n), rnd(10n ** 12n));
      const r = launchAddLiquidity(pr, rnd(10n ** 15n), rnd(10n ** 12n));
      expect(r.shares * pr.tokenReserve).toBeLessThanOrEqual(r.token * pr.shares);
      expect(r.shares * pr.quoteReserve).toBeLessThanOrEqual(r.quote * pr.shares);
      // taking those shares straight back never pays out more than was put in
      const after = pair(pr.tokenReserve + r.token, pr.quoteReserve + r.quote, pr.shares + r.shares);
      const back = launchRemoveLiquidity(after, r.shares);
      expect(back.token).toBeLessThanOrEqual(r.token);
      expect(back.quote).toBeLessThanOrEqual(r.quote);
    }
  });

  it('adding nothing, or to an empty pair, makes nothing', () => {
    const pr = pair(1_000n, 1_000n, 1_000n);
    expect(launchAddLiquidity(pr, 0n, 5n)).toEqual({ token: 0n, quote: 0n, shares: 0n });
    expect(launchAddLiquidity(pair(0n, 0n, 0n), 5n, 5n)).toEqual({ token: 0n, quote: 0n, shares: 0n });
  });

  it('removing pays a share of both reserves, rounded down', () => {
    const pr = pair(1_000n, 333n, 300n);
    expect(launchRemoveLiquidity(pr, 100n)).toEqual({ token: 333n, quote: 111n });
    expect(launchRemoveLiquidity(pr, 300n)).toEqual({ token: 1_000n, quote: 333n });
    expect(launchRemoveLiquidity(pair(5n, 5n, 0n), 1n)).toEqual({ token: 0n, quote: 0n });
  });
});

describe('quote assets', () => {
  it('both networks offer XLM, USDC, EURC and USDT0, and every one is found by its contract', () => {
    for (const net of ['testnet', 'mainnet']) {
      expect(LAUNCH_QUOTES[net].map((q) => q.code).sort()).toEqual(['EURC', 'USDC', 'USDT0', 'XLM']);
      for (const q of LAUNCH_QUOTES[net]) expect(launchQuoteOf(net, q.sac)).toBe(q);
    }
    expect(launchQuoteOf('mainnet', 'CNOTAQUOTE')).toBeNull();
  });
});
