import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { GoldenQuery } from '../golden/golden.query';
import { JudgmentQuery } from '../judgment/judgment.query';
import { QueryReading } from '../query/query-reading.policy';
import { SearchInput } from '../query/search.input';
import { type RuleSet, type SearchFound, SearchQuery } from '../query/search.query';
import type { QueryRow, TrialRow } from '../search.tables';
import { SearchMetrics } from './search-metrics.policy';
import type { BenchLine } from './trial-rules.policy';
import { TrialRules } from './trial-rules.policy';
import { TrialSet } from './trial-set.policy';

// 다시 찾아 견주는 읽기 (docs/검색.md 6장 ③ ⑥ · 13c, AI 없음). 기록하지 않는다.
//   compare  골든 질문 + 판정한 질문(최근 30일, 많이 물은 순 JUDGED_MAX개)을 지금 판 · 후보 판으로 한 번씩 찾아 줄마다 지표
//   credit   어제부터 판정한 질문에 쓰인 규칙마다(하루 RULES개) 그 규칙만 뺀 판으로 다시 찾아 nDCG를 견준다
// 서버 자신(LoopJob)이 부른다
@Injectable()
export class SearchBench extends BaseQuery {
  private static readonly RULES = 20;
  private static readonly KEYS_PER_RULE = 10;
  private static readonly DAY_MS = 86_400_000;

  constructor(
    db: Database,
    private readonly searches: SearchQuery,
    private readonly judgments: JudgmentQuery,
    private readonly goldens: GoldenQuery,
  ) {
    super(db);
  }

  async compare(
    actor: Actor,
    trial: Pick<TrialRow, 'id' | 'space_id' | 'add_rules' | 'retire_rule_ids' | 'weights'>,
    now: Date,
  ): Promise<BenchLine[]> {
    actor.assertOwnerOrSystem();
    const spaceId = trial.space_id;
    const current = await this.searches.ruleSet(spaceId);
    const next = TrialSet.of(current, trial);
    const lines: BenchLine[] = [];
    for (const golden of await this.goldens.live(actor, spaceId)) {
      const [a, b] = await this.both(spaceId, golden.q, now, current, next);
      const side = (f: SearchFound) => {
        const g = SearchMetrics.golden(SearchBench.ids(f), golden.must, golden.must_not);
        return { ndcg: null, recall: g.recall, bad: g.bad, size: SearchBench.size(f) };
      };
      lines.push({ q: golden.q, goldenId: golden.id, now: side(a), new: side(b), unjudged: 0 });
    }
    const judged = await this.judgedKeys(spaceId, now, TrialRules.JUDGED_MAX);
    const book = await this.judgments.grades(
      actor,
      spaceId,
      judged.map((j) => j.key),
    );
    for (const j of judged) {
      const grades = book.get(j.key) ?? new Map<string, number>();
      const [a, b] = await this.both(spaceId, j.q, now, current, next);
      const side = (f: SearchFound) => ({
        ndcg: SearchMetrics.ndcg(SearchBench.ids(f), grades),
        recall: null,
        bad: 0,
        size: SearchBench.size(f),
      });
      lines.push({
        q: j.q,
        goldenId: null,
        now: side(a),
        new: side(b),
        unjudged: SearchMetrics.unjudged(SearchBench.ids(b), grades),
      });
    }
    return lines;
  }

  /** 규칙마다 도움 · 해로움 (오늘 센 몫) */
  async credit(
    actor: Actor,
    spaceId: string,
    now: Date,
  ): Promise<{ ruleId: string; helpful: number; harmful: number }[]> {
    actor.assertOwnerOrSystem();
    const since = new Date(now.getTime() - SearchBench.DAY_MS);
    const judged = await this.judgedKeys(spaceId, now, TrialRules.JUDGED_MAX, since);
    const book = await this.judgments.grades(
      actor,
      spaceId,
      judged.map((j) => j.key),
    );
    const current = await this.searches.ruleSet(spaceId);
    const today = QueryReading.today(now);
    const users = new Map<string, { key: string; q: string }[]>();
    for (const j of judged)
      for (const id of QueryReading.read(j.q, current.rules, today).ruleIds)
        users.set(id, [...(users.get(id) ?? []), j]);
    const picked = [...users.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, SearchBench.RULES);
    const full = new Map<string, number | null>();
    const out: { ruleId: string; helpful: number; harmful: number }[] = [];
    for (const [ruleId, keys] of picked) {
      let helpful = 0;
      let harmful = 0;
      for (const j of keys.slice(0, SearchBench.KEYS_PER_RULE)) {
        const grades = book.get(j.key) ?? new Map<string, number>();
        if (!full.has(j.key))
          full.set(
            j.key,
            SearchMetrics.ndcg(
              SearchBench.ids(await this.find(spaceId, j.q, now, current)),
              grades,
            ),
          );
        const withIt = full.get(j.key) ?? null;
        const without = SearchMetrics.ndcg(
          SearchBench.ids(await this.find(spaceId, j.q, now, TrialSet.without(current, ruleId))),
          grades,
        );
        if (withIt === null || without === null) continue;
        if (without < withIt - SearchMetrics.WORSE) helpful += 1;
        else if (without > withIt + SearchMetrics.WORSE) harmful += 1;
      }
      if (helpful + harmful > 0) out.push({ ruleId, helpful, harmful });
    }
    return out;
  }

  /** 판정한 질문 열쇠와 마지막 질문 글 (많이 물은 순) */
  private judgedKeys(
    spaceId: string,
    now: Date,
    limit: number,
    judgedSince: Date | null = null,
  ): Promise<Pick<QueryRow, 'key' | 'q'>[]> {
    const since = new Date(now.getTime() - JudgmentQuery.DAYS * SearchBench.DAY_MS);
    const from = judgedSince ?? since;
    return this.sql<Pick<QueryRow, 'key' | 'q'>[]>`
      SELECT q.key, (array_agg(q.q ORDER BY q.created_at DESC))[1] AS q
      FROM search.queries q
      WHERE q.space_id = ${spaceId} AND q.created_at >= ${since}
        AND q.key IN (SELECT DISTINCT key FROM search.judgments
                      WHERE space_id = ${spaceId} AND created_at >= ${from})
      GROUP BY q.key ORDER BY count(*) DESC LIMIT ${limit}`;
  }

  private both(
    spaceId: string,
    q: string,
    now: Date,
    a: RuleSet,
    b: RuleSet,
  ): Promise<[SearchFound, SearchFound]> {
    return Promise.all([this.find(spaceId, q, now, a), this.find(spaceId, q, now, b)]);
  }

  private find(spaceId: string, q: string, now: Date, set: RuleSet): Promise<SearchFound> {
    return this.searches.collect(spaceId, SearchInput.from({ q }), now, set);
  }

  private static ids(found: SearchFound): string[] {
    return found.top.map((t) => t.card.id);
  }

  private static size(found: SearchFound): number {
    return found.top.length + found.related.length;
  }
}
