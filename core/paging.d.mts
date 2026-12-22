export interface PageAt {
  key: string;
  page: number;
}
export function pageOf<T>(list: T[], size: number, at: PageAt, key: string): { items: T[]; page: number; count: number };
export function pageNumbers(page: number, count: number, most?: number): number[];
