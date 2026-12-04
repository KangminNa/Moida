import type { JudgeBatchLine } from './loop-run';

/** 판정 표본의 후보: 지난 며칠 물은 질문 열쇠 하나 */
export interface PickCandidate {
  readonly key: string;
  readonly q: string;
  readonly searches: number;
  /** 시범 쪽으로 찾은 적이 있나 */
  readonly pilot: boolean;
  /** 마지막 모집단의 위 카드 (차례대로) */
  readonly topIds: readonly string[];
  /** 이미 판정한 카드 */
  readonly judged: ReadonlySet<string>;
}

// 판정 표본 고르기 (docs/검색.md 6.2 · 13c, AI 없음). 상태 없음.
// 위 CARDS장 가운데 판정 없는 카드가 있는 질문만, 시범 쪽 질문 → 많이 물은 질문 → 열쇠 순으로 KEYS개.
// 빈 결과 질문은 판정할 카드가 없어 제안 일이 본다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 루프 일을 열 때 쓴다
export class LoopPick {
  static readonly KEYS = 20;
  static readonly CARDS = 10;
  /** 표본을 찾는 기간 (일) */
  static readonly DAYS = 7;

  static judge(candidates: readonly PickCandidate[]): JudgeBatchLine[] {
    return candidates
      .map((c) => ({
        c,
        cardIds: c.topIds.slice(0, LoopPick.CARDS).filter((id) => !c.judged.has(id)),
      }))
      .filter((x) => x.cardIds.length > 0)
      .sort(
        (a, b) =>
          Number(b.c.pilot) - Number(a.c.pilot) ||
          b.c.searches - a.c.searches ||
          a.c.key.localeCompare(b.c.key),
      )
      .slice(0, LoopPick.KEYS)
      .map((x) => ({ key: x.c.key, q: x.c.q, cardIds: x.cardIds }));
  }
}
