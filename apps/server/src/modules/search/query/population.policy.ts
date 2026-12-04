import { createHash } from 'node:crypto';

/** 점수를 매긴 카드 한 장 */
export interface Scored<C> {
  readonly card: C & { readonly id: string };
  readonly score: number;
  /** 점수의 근거 (SearchScore의 Why) */
  readonly why: readonly string[];
}

// 모집단 (docs/검색.md 4장 ⑤, AI 없음): 점수 순 상위 N장 + 관련 K장, 해시.
// 해시 = 카드 id들(순서 그대로) + 가중치 판 + 쓴 규칙 (+ 후보 판의 견주기, S4). 같은 해시면 S3의 글 캐시가 그대로 쓴다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. SearchQuery가 쓴다
export class Population {
  static readonly TOP = 30;
  static readonly RELATED = 10;

  /** 점수가 0보다 큰 것만, 점수 내림차순 · 같으면 id 내림차순(새 카드 먼저) */
  static rank<C>(
    items: readonly Scored<C>[],
    size: number,
    skip: ReadonlySet<string> = new Set(),
  ): Scored<C>[] {
    return items
      .filter((i) => i.score > 0 && !skip.has(i.card.id))
      .sort((a, b) => b.score - a.score || (a.card.id < b.card.id ? 1 : -1))
      .slice(0, size);
  }

  static hash(
    top: readonly { id: string }[],
    related: readonly { id: string }[],
    weightsSeq: number,
    rulesDigest: string,
    trialId: string | null = null,
  ): string {
    const parts: unknown[] = [
      top.map((c) => c.id),
      related.map((c) => c.id),
      weightsSeq,
      rulesDigest,
    ];
    // 후보 판(시범 · 견주기)이면 견주기 id를 더한다. 지금 판의 해시는 S3와 같아 글 캐시가 그대로 맞는다
    if (trialId !== null) parts.push(trialId);
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  }
}
