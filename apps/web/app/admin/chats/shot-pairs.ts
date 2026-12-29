import type { PageShot } from '../../_hub/types';

/** 한 페이지의 한 크기: 고치기 전과 고친 뒤 */
export interface ShotPair {
  readonly path: string;
  readonly width: number;
  readonly before: PageShot | null;
  readonly after: PageShot | null;
}

// 전후 사진 짝짓기 (docs/허브.md 5d-3장). 사진은 찍은 차례로 온다.
// 짝은 마지막으로 찍은 때의 회차에 보인다: 고친 뒤가 있으면 그것과 그 앞의 고치기 전, 아직 고치는 중이면 고치기 전만
export function shotPairs(
  shots: readonly PageShot[],
  from: string,
  until: string | null,
): ShotPair[] {
  const known = until === null ? shots : shots.filter((s) => s.createdAt < until);
  const pairs = new Map<string, ShotPair>();
  for (const s of known) {
    const key = `${s.path} ${s.width}`;
    const was = pairs.get(key);
    const pair = { path: s.path, width: s.width };
    pairs.set(
      key,
      s.side === 'before'
        ? { ...pair, before: s, after: null }
        : { ...pair, before: was?.before ?? null, after: s },
    );
  }
  return [...pairs.values()]
    .filter((p) => ((p.after ?? p.before)?.createdAt ?? '') >= from)
    .sort((a, b) => a.path.localeCompare(b.path) || b.width - a.width);
}

/** 사진 위의 한 줄: Moda가 적은 문제와 AI 없이 본 것 */
export function shotTroubles(s: PageShot, note: string | null): string[] {
  return [
    note,
    s.wide > 1 && `옆으로 ${s.wide}px 넘침`,
    s.status !== null && s.status >= 400 && `응답 ${s.status}`,
    s.errors > 0 && `콘솔 오류 ${s.errors}개`,
  ].filter((t): t is string => Boolean(t));
}
