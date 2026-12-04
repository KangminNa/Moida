import type { WeightValues } from '../rule/weights';
import type { CardRow } from '../search.tables';
import type { Reading } from './query-reading.policy';

/** 점수를 매기는 카드의 칸 */
export type ScoredCard = Pick<
  CardRow,
  'id' | 'category' | 'title' | 'line' | 'facts' | 'region' | 'starts_on' | 'ends_on' | 'fetched_at'
>;

/** 점수의 근거 (docs/검색.md 13.3) */
export type Why = 'title' | 'line' | 'facts' | 'category' | 'region' | 'date' | 'fresh';

// 점수 (docs/검색.md 4장 ④, AI 없음): 카드 + 질문 읽기 + 가중치 판 → 점수와 근거.
// 맞은 낱말의 몫 × 가중치, 지역 · 기간 · 카테고리가 맞으면 그 가중치, 새로움은 반감기로 줄어든다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. SearchQuery가 쓴다
export class SearchScore {
  static of(
    card: ScoredCard,
    reading: Reading,
    weights: WeightValues,
    now: Date,
  ): { score: number; why: Why[] } {
    const why: Why[] = [];
    let score = 0;
    const words = reading.words;
    const add = (reason: Why, value: number) => {
      if (value <= 0) return;
      score += value;
      why.push(reason);
    };
    const share = (text: string) =>
      words.length === 0 ? 0 : words.filter((w) => text.includes(w)).length / words.length;
    add('title', weights.title * share(card.title.toLowerCase()));
    add('line', weights.line * share(card.line.toLowerCase()));
    add('facts', weights.facts * share(SearchScore.factText(card.facts)));
    if (reading.categories.includes(card.category.toLowerCase())) add('category', weights.category);
    if (reading.region !== null && card.region?.startsWith(reading.region))
      add('region', weights.region);
    if (
      reading.from !== null &&
      reading.to !== null &&
      SearchScore.overlaps(card, reading.from, reading.to)
    )
      add('date', weights.date);
    const ageDays = Math.max(0, (now.getTime() - card.fetched_at.getTime()) / 86_400_000);
    add('fresh', weights.fresh * 0.5 ** (ageDays / weights.half_life_days));
    return { score: Math.round(score * 1000) / 1000, why };
  }

  /** 카드의 기간이 질문의 기간과 겹치는가 (날짜가 없는 카드는 겹치지 않는다: 날짜 점수만 없다) */
  private static overlaps(card: ScoredCard, from: string, to: string): boolean {
    const start = card.starts_on ?? card.ends_on;
    const end = card.ends_on ?? card.starts_on;
    if (start === null || end === null) return false;
    return start <= to && end >= from;
  }

  private static factText(facts: unknown): string {
    return Object.values((facts ?? {}) as Record<string, unknown>)
      .filter((v): v is string => typeof v === 'string')
      .join(' ')
      .toLowerCase();
  }
}
