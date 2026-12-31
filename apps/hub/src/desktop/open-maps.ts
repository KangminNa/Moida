import type { MapBook } from '../map-book';

/** 앱 화면의 "사이트 지도" (docs/허브.md 8n-6장): 사이트마다 기억한 화면의 수 */
export interface MapsView {
  readonly items: readonly { readonly site: string; readonly count: number }[];
}

export function mapsView(book: MapBook): MapsView {
  const count = new Map<string, number>();
  for (const { site } of book.list) count.set(site, (count.get(site) ?? 0) + 1);
  return { items: [...count].map(([site, n]) => ({ site, count: n })) };
}
