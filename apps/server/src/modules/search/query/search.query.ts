import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { CardQuery } from '../card/card.query';
import { Weights } from '../rule/weights';
import type { CardRow, RuleRow, WeightRow } from '../search.tables';
import { Population, type Scored } from './population.policy';
import { QueryReading, type Reading } from './query-reading.policy';
import type { SearchInput } from './search.input';
import { CardHitView, SearchPlanView, SearchResultView } from './search.view';
import { SearchScore } from './search-score.policy';

/** grep으로 읽는 카드의 칸 */
type HitRow = Pick<
  CardRow,
  | 'id'
  | 'kind'
  | 'category'
  | 'title'
  | 'line'
  | 'facts'
  | 'region'
  | 'starts_on'
  | 'ends_on'
  | 'url'
  | 'source_name'
  | 'fetched_at'
>;

/** 서버가 정한 모집단 (응답과 기록이 함께 쓴다) */
export interface SearchFound {
  readonly reading: Reading;
  readonly weightsSeq: number;
  readonly top: readonly Scored<HitRow>[];
  readonly related: readonly Scored<HitRow>[];
  readonly hash: string;
}

// 검색 흐름의 읽기 (docs/검색.md 4장 ①~⑤, AI 없음): 질문 읽기 → grep(공개 · 만료 · 지역 · 기간으로 먼저 줄임) →
// 관련 붙이기 → 점수 → 모집단. 기록은 SearchService가, 시험대(plan)는 기록하지 않는다
@Injectable()
export class SearchQuery extends BaseQuery {
  /** grep으로 먼저 읽는 카드 수 (점수는 그 안에서) */
  private static readonly GREP_MAX = 300;
  private static readonly RELATED_MAX = 100;
  private static readonly COLUMNS = [
    'id',
    'kind',
    'category',
    'title',
    'line',
    'facts',
    'region',
    'starts_on',
    'ends_on',
    'url',
    'source_name',
    'fetched_at',
  ] as const;

  /** 시험대 (관리자만): 비공개 카드까지, 쓴 규칙 · 가중치 판과 함께. 기록하지 않는다 */
  async plan(actor: Actor, req: SearchInput): Promise<SearchPlanView> {
    actor.assertOwner();
    const found = await this.collect(actor.requireSpace(), req, true, new Date());
    return new SearchPlanView(
      SearchQuery.view(found),
      found.reading.ruleIds,
      found.weightsSeq,
      found.reading.related,
    );
  }

  /** 공간의 쓰는 규칙 · 가중치 판으로 모집단을 정한다. 비공개는 seePrivate일 때만 */
  async collect(
    spaceId: string,
    req: SearchInput,
    seePrivate: boolean,
    now: Date,
  ): Promise<SearchFound> {
    const rules = await this.sql<Pick<RuleRow, 'id' | 'version' | 'kind' | 'term' | 'value'>[]>`
      SELECT id, version, kind, term, value FROM search.rules
      WHERE space_id = ${spaceId} AND status = 'active'`;
    const [latest] = await this.sql<Pick<WeightRow, 'seq' | 'values'>[]>`
      SELECT seq, "values" FROM search.weights WHERE space_id = ${spaceId} ORDER BY seq DESC LIMIT 1`;
    const weights = Weights.valuesOf(latest ?? null);
    const today = QueryReading.today(now);
    const reading = QueryReading.read(req.q, rules, today);
    const score = (rows: readonly HitRow[]) =>
      rows.map((card) => ({ card, ...SearchScore.of(card, reading, weights, now) }));
    const main = await this.grep(spaceId, reading, seePrivate, now, today);
    const top = Population.rank(score(main), req.limit);
    const near =
      reading.related.length === 0 ? [] : await this.near(spaceId, reading, seePrivate, now, today);
    const related = Population.rank(
      score(near),
      Population.RELATED,
      new Set(top.map((t) => t.card.id)),
    );
    const weightsSeq = latest?.seq ?? 0;
    return {
      reading,
      weightsSeq,
      top,
      related,
      hash: Population.hash(
        top.map((t) => t.card),
        related.map((t) => t.card),
        weightsSeq,
        reading.rulesDigest,
      ),
    };
  }

  /** 응답 모양 */
  static view(found: SearchFound): SearchResultView {
    const hit = (s: Scored<HitRow>) => new CardHitView(s.card, s.score, s.why);
    return new SearchResultView(
      found.reading.key,
      found.reading,
      { hash: found.hash, size: found.top.length + found.related.length },
      found.top.map(hit),
      found.related.map(hit),
    );
  }

  /** ② grep: 낱말 하나라도 · 카테고리가 맞는 카드. 낱말 · 카테고리가 없으면 지역 · 기간만으로 */
  private async grep(
    spaceId: string,
    reading: Reading,
    seePrivate: boolean,
    now: Date,
    today: string,
  ): Promise<HitRow[]> {
    const sql = this.sql;
    const terms = [
      ...reading.words.map((w) => sql`grep_text LIKE ${`%${CardQuery.literal(w)}%`}`),
      ...(reading.categories.length > 0
        ? [sql`lower(category) = ANY(${reading.categories as string[]})`]
        : []),
    ];
    if (terms.length === 0 && reading.region === null && reading.from === null) return [];
    const match =
      terms.length === 0 ? sql`` : sql`AND (${terms.reduce((all, t) => sql`${all} OR ${t}`)})`;
    return sql<HitRow[]>`
      SELECT ${sql(SearchQuery.COLUMNS)} FROM search.cards
      WHERE ${this.alive(spaceId, reading, seePrivate, now, today)} ${match}
      ORDER BY id DESC LIMIT ${SearchQuery.GREP_MAX}`;
  }

  /** ③ 관련 붙이기: relate 규칙이 가리킨 카테고리의 카드 (지역 · 기간은 같게) */
  private near(
    spaceId: string,
    reading: Reading,
    seePrivate: boolean,
    now: Date,
    today: string,
  ): Promise<HitRow[]> {
    const sql = this.sql;
    return sql<HitRow[]>`
      SELECT ${sql(SearchQuery.COLUMNS)} FROM search.cards
      WHERE ${this.alive(spaceId, reading, seePrivate, now, today)}
        AND lower(category) = ANY(${reading.related as string[]})
      ORDER BY id DESC LIMIT ${SearchQuery.RELATED_MAX}`;
  }

  /** 살아 있는 카드: 공간 · 공개 · 바뀌지 않음 · 만료 전 · 지역 · 기간 (지역 · 날짜가 없는 카드는 거르지 않는다) */
  private alive(spaceId: string, reading: Reading, seePrivate: boolean, now: Date, today: string) {
    const sql = this.sql;
    const visible = seePrivate ? sql`` : sql`AND visibility = 'public'`;
    const region =
      reading.region === null
        ? sql``
        : sql`AND (region IS NULL OR region LIKE ${`${reading.region}%`})`;
    const when =
      reading.from === null || reading.to === null
        ? sql`AND (ends_on IS NULL OR ends_on >= ${today})`
        : sql`AND (coalesce(starts_on, ends_on) IS NULL OR coalesce(starts_on, ends_on) <= ${reading.to})
              AND (coalesce(ends_on, starts_on) IS NULL OR coalesce(ends_on, starts_on) >= ${reading.from})`;
    return sql`space_id = ${spaceId} AND replaced_by IS NULL
      AND (expires_at IS NULL OR expires_at > ${now}) ${visible} ${region} ${when}`;
  }
}
