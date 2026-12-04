import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { CardQuery } from '../card/card.query';
import { Weights, type WeightValues } from '../rule/weights';
import type { CardRow, RuleRow, TrialRow, WeightRow } from '../search.tables';
import { TrialRules } from '../trial/trial-rules.policy';
import { TrialSet } from '../trial/trial-set.policy';
import { Population, type Scored } from './population.policy';
import { QueryReading, type Reading, type ReadingRule } from './query-reading.policy';
import type { SearchInput } from './search.input';
import {
  CardHitView,
  type QuotaLeftView,
  type SearchArticleView,
  SearchPlanView,
  SearchResultView,
} from './search.view';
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

/** 찾을 때 쓰는 규칙 · 가중치 한 벌: 지금 판, 또는 견주기의 후보 판 (TrialSet) */
export interface RuleSet {
  readonly rules: readonly ReadingRule[];
  readonly weights: WeightValues;
  readonly weightsSeq: number;
  /** 후보 판이면 그 견주기 (모집단 해시 재료) */
  readonly trialId: string | null;
}

/** 서버가 정한 모집단 (응답과 기록이 함께 쓴다) */
export interface SearchFound {
  readonly reading: Reading;
  readonly weightsSeq: number;
  readonly top: readonly Scored<HitRow>[];
  readonly related: readonly Scored<HitRow>[];
  readonly hash: string;
  /** 이 모집단을 정한 후보 판의 견주기 (지금 판이면 null) */
  readonly trialId: string | null;
}

/** 사람의 검색: 시범 중이면 그 견주기와 쪽 */
export interface LiveFound extends SearchFound {
  readonly pilot: { readonly trialId: string; readonly arm: 'now' | 'pilot' } | null;
}

// 검색 흐름의 읽기 (docs/검색.md 4장 ①~⑤, AI 없음): 질문 읽기 → grep(만료 · 지역 · 기간으로 먼저 줄임) →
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

  /** 시험대 (관리자만): 쓴 규칙 · 가중치 판과 함께. 기록하지 않는다 */
  async plan(actor: Actor, req: SearchInput): Promise<SearchPlanView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const found = await this.collect(spaceId, req, new Date(), await this.ruleSet(spaceId));
    return new SearchPlanView(
      SearchQuery.view(found, null, null, null),
      found.reading.ruleIds,
      found.weightsSeq,
      found.reading.related,
    );
  }

  /** 공간의 쓰는 규칙 · 가중치 판 */
  async ruleSet(spaceId: string): Promise<RuleSet> {
    const rules = await this.sql<Pick<RuleRow, 'id' | 'version' | 'kind' | 'term' | 'value'>[]>`
      SELECT id, version, kind, term, value FROM search.rules
      WHERE space_id = ${spaceId} AND status = 'active'`;
    const [latest] = await this.sql<Pick<WeightRow, 'seq' | 'values'>[]>`
      SELECT seq, "values" FROM search.weights WHERE space_id = ${spaceId} ORDER BY seq DESC LIMIT 1`;
    return {
      rules,
      weights: Weights.valuesOf(latest ?? null),
      weightsSeq: latest?.seq ?? 0,
      trialId: null,
    };
  }

  /**
   * 사람 · 에이전트의 검색: 지금 판으로 읽고, 시범 중인 견주기가 있으면 질문 열쇠로 쪽을 정한다 (TrialRules.inPilot).
   * 시범 쪽이면 후보 판으로 다시 찾는다
   */
  async collectLive(spaceId: string, req: SearchInput, now: Date): Promise<LiveFound> {
    const current = await this.ruleSet(spaceId);
    const found = await this.collect(spaceId, req, now, current);
    const [trial] = await this.sql<
      Pick<TrialRow, 'id' | 'add_rules' | 'retire_rule_ids' | 'weights'>[]
    >`
      SELECT id, add_rules, retire_rule_ids, weights FROM search.trials
      WHERE space_id = ${spaceId} AND status = 'piloting' LIMIT 1`;
    if (!trial) return { ...found, pilot: null };
    if (!TrialRules.inPilot(found.reading.key))
      return { ...found, pilot: { trialId: trial.id, arm: 'now' } };
    const tried = await this.collect(spaceId, req, now, TrialSet.of(current, trial));
    return { ...tried, pilot: { trialId: trial.id, arm: 'pilot' } };
  }

  /** 규칙 · 가중치 한 벌로 모집단을 정한다 (기록하지 않음. 견주기 · 도움 세기도 이것으로 다시 찾는다) */
  async collect(spaceId: string, req: SearchInput, now: Date, set: RuleSet): Promise<SearchFound> {
    const weights = set.weights;
    const today = QueryReading.today(now);
    const reading = QueryReading.read(req.q, set.rules, today);
    const score = (rows: readonly HitRow[]) =>
      rows.map((card) => ({ card, ...SearchScore.of(card, reading, weights, now) }));
    const main = await this.grep(spaceId, reading, now, today);
    const top = Population.rank(score(main), req.limit);
    const near = reading.related.length === 0 ? [] : await this.near(spaceId, reading, now, today);
    const related = Population.rank(
      score(near),
      Population.RELATED,
      new Set(top.map((t) => t.card.id)),
    );
    return {
      reading,
      weightsSeq: set.weightsSeq,
      top,
      related,
      trialId: set.trialId,
      hash: Population.hash(
        top.map((t) => t.card),
        related.map((t) => t.card),
        set.weightsSeq,
        reading.rulesDigest,
        set.trialId,
      ),
    };
  }

  /** 응답 모양. 글 · 남은 횟수는 사람의 검색에만 */
  static view(
    found: SearchFound,
    queryId: string | null,
    article: SearchArticleView | null,
    quota: QuotaLeftView | null,
  ): SearchResultView {
    const hit = (s: Scored<HitRow>) => new CardHitView(s.card, s.score, s.why);
    return new SearchResultView(
      queryId,
      found.reading.key,
      found.reading,
      { hash: found.hash, size: found.top.length + found.related.length },
      found.top.map(hit),
      found.related.map(hit),
      article,
      quota,
    );
  }

  /** ② grep: 낱말 하나라도 · 카테고리가 맞는 카드. 낱말 · 카테고리가 없으면 지역 · 기간만으로 */
  private async grep(
    spaceId: string,
    reading: Reading,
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
      WHERE ${this.alive(spaceId, reading, now, today)} ${match}
      ORDER BY id DESC LIMIT ${SearchQuery.GREP_MAX}`;
  }

  /** ③ 관련 붙이기: relate 규칙이 가리킨 카테고리의 카드 (지역 · 기간은 같게) */
  private near(spaceId: string, reading: Reading, now: Date, today: string): Promise<HitRow[]> {
    const sql = this.sql;
    return sql<HitRow[]>`
      SELECT ${sql(SearchQuery.COLUMNS)} FROM search.cards
      WHERE ${this.alive(spaceId, reading, now, today)}
        AND lower(category) = ANY(${reading.related as string[]})
      ORDER BY id DESC LIMIT ${SearchQuery.RELATED_MAX}`;
  }

  /** 살아 있는 카드: 공간 · 바뀌지 않음 · 만료 전 · 지역 · 기간 (지역 · 날짜가 없는 카드는 거르지 않는다) */
  private alive(spaceId: string, reading: Reading, now: Date, today: string) {
    const sql = this.sql;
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
      AND (expires_at IS NULL OR expires_at > ${now}) ${region} ${when}`;
  }
}
