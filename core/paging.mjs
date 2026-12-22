// Page numbers under a long list.

/**
 * One page of a list. `at` is the page the user went to and the `key` (search, order, filter) it was for: with another
 * key the list starts at its first page again. A page that no longer exists becomes the last one.
 * @template T @param {T[]} list @param {number} size @param {{ key: string, page: number }} at @param {string} key
 */
export function pageOf(list, size, at, key) {
  const count = Math.max(1, Math.ceil(list.length / size));
  const page = at.key === key ? Math.min(Math.max(1, at.page), count) : 1;
  return { items: list.slice((page - 1) * size, page * size), page, count };
}

/** The numbers to show, at most `most` of them, with the current one in the middle where there are more. */
export function pageNumbers(page, count, most = 10) {
  const first = Math.max(1, Math.min(page - Math.floor(most / 2), count - most + 1));
  return Array.from({ length: Math.min(most, count) }, (_, i) => first + i);
}
