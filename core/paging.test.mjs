import { describe, expect, it } from 'vitest';
import { pageNumbers, pageOf } from './paging.mjs';

describe('page numbers', () => {
  const list = Array.from({ length: 25 }, (_, i) => i);
  it('cuts a list into pages and shows every item once', () => {
    expect(pageOf(list, 9, { key: 'a', page: 1 }, 'a')).toEqual({ items: [0, 1, 2, 3, 4, 5, 6, 7, 8], page: 1, count: 3 });
    expect([1, 2, 3].flatMap((page) => pageOf(list, 9, { key: 'a', page }, 'a').items)).toEqual(list);
    expect(pageOf([], 9, { key: '', page: 4 }, '')).toEqual({ items: [], page: 1, count: 1 });
  });
  it('starts again for another search, and stays on a page that exists', () => {
    expect(pageOf(list, 9, { key: 'usdc', page: 3 }, 'xlm').page).toBe(1);
    expect(pageOf(list.slice(0, 10), 9, { key: 'a', page: 3 }, 'a')).toEqual({ items: [9], page: 2, count: 2 });
    expect(pageOf(list, 9, { key: 'a', page: 0 }, 'a').page).toBe(1);
  });
  it('shows ten numbers at most, the current one among them', () => {
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
    for (let page = 1; page <= 40; page++) {
      const n = pageNumbers(page, 40);
      expect(n).toHaveLength(10);
      expect(n).toContain(page);
      expect(n[0] >= 1 && n[9] <= 40 && n.every((x, i) => i === 0 || x === n[i - 1] + 1)).toBe(true);
    }
  });
});
