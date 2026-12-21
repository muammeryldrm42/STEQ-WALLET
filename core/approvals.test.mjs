import { describe, expect, it } from 'vitest';
import { findApprovals, untilText } from './approvals.mjs';

const call = (contract, fn, args, subs = []) => ({ contract, fn, args, subs });

describe('spending permissions in a site request', () => {
  it('finds a token allowance and a hidden one inside another call', () => {
    const plain = call('CUSDC', 'approve', ['CVAULT', 'CSPENDER', 50_000_000n, 900]);
    expect(findApprovals([plain])).toMatchObject([{ kind: 'token', contract: 'CUSDC', spender: 'CSPENDER', amount: 50_000_000n, unlimited: false, revoke: false }]);
    expect(findApprovals([call('CGAME', 'claim_reward', ['CVAULT'], [plain])])).toHaveLength(1);
  });
  it('marks unlimited amounts, and amounts of 0 as taking the permission back', () => {
    expect(findApprovals([call('CUSDC', 'approve', ['CVAULT', 'CS', 2n ** 127n - 1n, 900])])[0].unlimited).toBe(true);
    expect(findApprovals([call('CUSDC', 'approve', ['CVAULT', 'CS', 0n, 0])])[0].revoke).toBe(true);
  });
  it('tells one NFT from a whole collection', () => {
    expect(findApprovals([call('CNFT', 'approve', ['CVAULT', 'CS', 7, 900])])[0]).toMatchObject({ kind: 'nft', tokenId: 7 });
    expect(findApprovals([call('CNFT', 'approve_for_all', ['CVAULT', 'CS', 900])])[0].kind).toBe('nftAll');
  });
  it('leaves ordinary calls alone', () => {
    expect(findApprovals([call('CXLM', 'transfer', ['CVAULT', 'CS', 1n]), call('CNFT', 'mint', ['CVAULT'])])).toEqual([]);
  });
  it('says how long a permission lasts', () => {
    expect([untilText(1000, 1000), untilText(1720, 1000), untilText(18_280, 1000), untilText(519_400, 1000)]).toEqual(['already expired', 'about 60 minutes', 'about 24 hours', 'about 30 days']);
  });
});
