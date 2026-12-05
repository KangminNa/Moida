import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Conflict, Database, Forbidden, NotFound } from '../../platform';
import { JudgmentQuery } from '../judgment/judgment.query';
import { QueryReading } from '../query/query-reading.policy';
import { SearchQuery } from '../query/search.query';
import type { CardRow, LoopRunRow, QueryRow, RuleRow, TrialRow } from '../search.tables';
import { SearchMetrics } from '../trial/search-metrics.policy';
import type { ArmSignals } from '../trial/trial-rules.policy';
import type { RunIdInput } from './loop.input';
import { JudgeBatchView, LoopBoardView, LoopRunView, TuneBatchView } from './loop.view';
import { LoopPick, type PickCandidate } from './loop-pick.policy';
import type { JudgeBatchLine } from './loop-run';

// 발전 루프의 읽기 (docs/검색.md 6장 · 13c): 성적판, 판정 표본 고르기, 판정 일 · 제안 일의 재료, 시범 신호.
// 판정 일 · 제안 일의 작업 토큰은 그 루프 일(runId) 하나에만 닿는다 (task-kinds.json의 reads)
@Injectable()
export class LoopQuery extends BaseQuery {
  private static readonly DAY_MS = 86_400_000;
  private static readonly WEAK_NDCG = 0.6;
  private static readonly LIST_MAX = 20;

  constructor(
    db: Database,
    private readonly judgments: JudgmentQuery,
    private readonly searches: SearchQuery,
  ) {
    super(db);
  }

  /** 지난 7일 검색이 있거나 끝나지 않은 견주기가 있는 공간 (서버 자신) */
  async spaces(actor: Actor, now: Date): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const since = new Date(now.getTime() - LoopPick.DAYS * LoopQuery.DAY_MS);
    const rows = await this.sql<{ space_id: string }[]>`
      SELECT DISTINCT space_id FROM search.queries WHERE created_at >= ${since}
      UNION SELECT space_id FROM search.trials WHERE status IN ('comparing', 'piloting')`;
    return rows.map((r) => r.space_id);
  }

  /** 그날의 루프 일들과 끝나지 않은 견주기 (서버 자신 · 관리자) */
  async today(
    actor: Actor,
    spaceId: string,
    day: string,
  ): Promise<{
    runs: ReadonlyMap<LoopRunRow['kind'], LoopRunRow>;
    trial: Readonly<TrialRow> | null;
  }> {
    actor.assertOwnerOrSystem();
    const runs = await this.sql<LoopRunRow[]>`
      SELECT * FROM search.loop_runs WHERE space_id = ${spaceId} AND day = ${day}`;
    const [trial] = await this.sql<TrialRow[]>`
      SELECT * FROM search.trials
      WHERE space_id = ${spaceId} AND status IN ('comparing', 'piloting', 'won') LIMIT 1`;
    return { runs: new Map(runs.map((r) => [r.kind, r])), trial: trial ?? null };
  }

  /** 루프 일을 연 뒤 한 것: AI 판정 수 · AI가 연 견주기 (서버 자신) */
  async doneSince(
    actor: Actor,
    spaceId: string,
    since: Date,
  ): Promise<{ judgments: number; trialId: string | null }> {
    actor.assertOwnerOrSystem();
    const [j] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.judgments
      WHERE space_id = ${spaceId} AND judged_by = 'ai' AND created_at >= ${since}`;
    const [t] = await this.sql<{ id: string }[]>`
      SELECT id FROM search.trials
      WHERE space_id = ${spaceId} AND created_by = 'ai' AND created_at >= ${since}
      ORDER BY created_at LIMIT 1`;
    return { judgments: j?.n ?? 0, trialId: t?.id ?? null };
  }

  /** 어제부터 판정이 있나 (도움 세기를 열지) */
  async judgedRecently(actor: Actor, spaceId: string, now: Date): Promise<boolean> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.judgments
      WHERE space_id = ${spaceId} AND created_at >= ${new Date(now.getTime() - LoopQuery.DAY_MS)}`;
    return (row?.n ?? 0) > 0;
  }

  /** 판정 표본 (LoopPick): 지난 7일 물은 질문의 마지막 모집단에서 판정 없는 위 카드 */
  async judgeSample(actor: Actor, spaceId: string, now: Date): Promise<JudgeBatchLine[]> {
    actor.assertOwnerOrSystem();
    const since = new Date(now.getTime() - LoopPick.DAYS * LoopQuery.DAY_MS);
    const rows = await this.sql<
      (Pick<QueryRow, 'key' | 'q'> & { searches: number; pilot: boolean; top_ids: string[] })[]
    >`
      SELECT r.key, r.q, r.searches, r.pilot,
        p.card_ids[1:LEAST(coalesce(p.top_size, cardinality(p.card_ids)), ${LoopPick.CARDS})] AS top_ids
      FROM (
        SELECT key, q, population_hash,
          count(*) OVER (PARTITION BY key)::int AS searches,
          bool_or(coalesce(arm = 'pilot', false)) OVER (PARTITION BY key) AS pilot,
          row_number() OVER (PARTITION BY key ORDER BY created_at DESC) AS rn
        FROM search.queries
        WHERE space_id = ${spaceId} AND created_at >= ${since} AND size > 0
      ) r
      JOIN search.populations p ON p.space_id = ${spaceId} AND p.hash = r.population_hash
      WHERE r.rn = 1
      ORDER BY r.pilot DESC, r.searches DESC LIMIT 200`;
    const book = await this.judgments.grades(
      actor,
      spaceId,
      rows.map((r) => r.key),
    );
    const candidates: PickCandidate[] = rows.map((r) => ({
      key: r.key,
      q: r.q,
      searches: r.searches,
      pilot: r.pilot,
      topIds: r.top_ids ?? [],
      judged: new Set(book.get(r.key)?.keys() ?? []),
    }));
    return LoopPick.judge(candidates);
  }

  /** 판정 일의 표본 (그 판정 일의 작업 토큰 · 관리자) */
  async judgeBatch(actor: Actor, req: RunIdInput): Promise<JudgeBatchView> {
    const run = await this.openRun(actor, req.runId, 'judge');
    const lines = LoopQuery.batchOf(run);
    const ids = lines.flatMap((l) => l.cardIds);
    const cards = await this.sql<
      Pick<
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
        | 'source_name'
      >[]
    >`
      SELECT id, kind, category, title, line, facts, region, starts_on, ends_on, source_name
      FROM search.cards WHERE space_id = ${run.space_id} AND id = ANY(${ids}::uuid[])`;
    const byId = new Map(cards.map((c) => [c.id, c]));
    return new JudgeBatchView(
      run.id,
      lines.map((l) => ({
        key: l.key,
        q: l.q,
        cards: l.cardIds.flatMap((id) => {
          const c = byId.get(id);
          return c ? [c] : [];
        }),
      })),
    );
  }

  /** 판정 일의 표본을 (열쇠 → 카드들)로 (판정 저장의 확인). 열린 판정 일이 아니면 409 */
  async batchPairs(
    actor: Actor,
    runId: string,
  ): Promise<{ spaceId: string; pairs: ReadonlyMap<string, ReadonlySet<string>> }> {
    const run = await this.openRun(actor, runId, 'judge');
    return {
      spaceId: run.space_id,
      pairs: new Map(LoopQuery.batchOf(run).map((l) => [l.key, new Set(l.cardIds)])),
    };
  }

  /** 열린 제안 일인지 확인 (제안 저장). 그 공간 */
  async tuneSpace(actor: Actor, runId: string): Promise<string> {
    return (await this.openRun(actor, runId, 'tune')).space_id;
  }

  /** 제안 일의 재료: 빈 결과 질문 · 낮은 nDCG 질문 · 쓰는 규칙 · 가중치 · 지난 견주기 */
  async tuneBatch(actor: Actor, req: RunIdInput): Promise<TuneBatchView> {
    const run = await this.openRun(actor, req.runId, 'tune');
    const spaceId = run.space_id;
    const since = new Date(Date.now() - LoopPick.DAYS * LoopQuery.DAY_MS);
    const empty = await this.sql<(Pick<QueryRow, 'q' | 'key'> & { searches: number })[]>`
      SELECT key, (array_agg(q ORDER BY created_at DESC))[1] AS q, count(*)::int AS searches
      FROM search.queries WHERE space_id = ${spaceId} AND created_at >= ${since} AND size = 0
      GROUP BY key ORDER BY searches DESC LIMIT ${LoopQuery.LIST_MAX}`;
    const latest = await this.latestTops(spaceId, since);
    const book = await this.judgments.grades(
      actor,
      spaceId,
      latest.map((l) => l.key),
      run.id,
    );
    const titles = await this.sql<{ id: string; title: string; category: string }[]>`
      SELECT id, title, category FROM search.cards
      WHERE space_id = ${spaceId} AND id = ANY(${latest.flatMap((l) => l.top_ids)}::uuid[])`;
    const titleOf = new Map(titles.map((t) => [t.id, t]));
    const weak = latest
      .map((l) => {
        const grades = book.get(l.key) ?? new Map<string, number>();
        return { l, grades, ndcg: SearchMetrics.ndcg(l.top_ids, grades) };
      })
      .filter((x) => x.ndcg !== null && x.ndcg < LoopQuery.WEAK_NDCG)
      .slice(0, LoopQuery.LIST_MAX)
      .map((x) => ({
        q: x.l.q,
        key: x.l.key,
        ndcg: x.ndcg ?? 0,
        cards: x.l.top_ids.map((id) => ({
          id,
          title: titleOf.get(id)?.title ?? '',
          category: titleOf.get(id)?.category ?? '',
          grade: x.grades.get(id) ?? null,
        })),
      }));
    const rules = await this.sql<
      Pick<RuleRow, 'id' | 'kind' | 'term' | 'value' | 'created_by' | 'helpful' | 'harmful'>[]
    >`
      SELECT id, kind, term, value, created_by, helpful, harmful FROM search.rules
      WHERE space_id = ${spaceId} AND status = 'active' ORDER BY kind, term`;
    const set = await this.searches.ruleSet(spaceId);
    const trials = await this.sql<Pick<TrialRow, 'why' | 'status' | 'created_at'>[]>`
      SELECT why, status, created_at FROM search.trials WHERE space_id = ${spaceId}
      ORDER BY created_at DESC LIMIT 5`;
    return new TuneBatchView(run.id, empty, weak, rules, { ...set.weights }, trials);
  }

  /** 성적판 (관리자): 지난 7일 지표와 루프 일 */
  async board(actor: Actor): Promise<LoopBoardView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const since = new Date(Date.now() - LoopPick.DAYS * LoopQuery.DAY_MS);
    const [count] = await this.sql<{ searches: number; empty: number }[]>`
      SELECT count(*)::int AS searches, count(*) FILTER (WHERE size = 0)::int AS empty
      FROM search.queries WHERE space_id = ${spaceId} AND created_at >= ${since}`;
    const latest = await this.latestTops(spaceId, since);
    const book = await this.judgments.grades(
      actor,
      spaceId,
      latest.map((l) => l.key),
    );
    const judged = latest.filter((l) => (book.get(l.key)?.size ?? 0) > 0);
    const ndcg = SearchMetrics.mean(
      judged.map((l) => SearchMetrics.ndcg(l.top_ids, book.get(l.key) ?? new Map())),
    );
    const unjudged = judged.reduce(
      (sum, l) => sum + SearchMetrics.unjudged(l.top_ids, book.get(l.key) ?? new Map()),
      0,
    );
    const runs = await this.sql<LoopRunRow[]>`
      SELECT * FROM search.loop_runs WHERE space_id = ${spaceId}
      ORDER BY created_at DESC LIMIT ${LoopQuery.LIST_MAX}`;
    return new LoopBoardView(
      {
        searches: count?.searches ?? 0,
        empty: SearchMetrics.rate(count?.empty ?? 0, count?.searches ?? 0),
        judgedKeys: judged.length,
        ndcg,
        unjudged,
      },
      runs.map((r) => new LoopRunView(r)),
    );
  }

  /** 시범의 신호: 쪽마다 검색 수 · 빈 결과 · 출처를 누른 검색 (서버 자신 · 관리자) */
  async signals(actor: Actor, trialId: string): Promise<{ now: ArmSignals; pilot: ArmSignals }> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<
      { arm: 'now' | 'pilot'; searches: number; empty: number; clicked: number }[]
    >`
      SELECT q.arm, count(*)::int AS searches, count(*) FILTER (WHERE q.size = 0)::int AS empty,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM search.clicks c WHERE c.query_id = q.id))::int AS clicked
      FROM search.queries q WHERE q.trial_id = ${trialId} AND q.asked_by = 'reader'
      GROUP BY q.arm`;
    const zero: ArmSignals = { searches: 0, empty: 0, clicked: 0 };
    const of = (arm: 'now' | 'pilot') => {
      const r = rows.find((x) => x.arm === arm);
      return r ? { searches: r.searches, empty: r.empty, clicked: r.clicked } : zero;
    };
    return { now: of('now'), pilot: of('pilot') };
  }

  /** 오늘(Asia/Seoul) */
  static day(now: Date): string {
    return QueryReading.today(now);
  }

  /** 질문 열쇠마다 마지막 모집단의 위 10장 (지난 며칠) */
  private latestTops(
    spaceId: string,
    since: Date,
  ): Promise<(Pick<QueryRow, 'key' | 'q'> & { top_ids: string[] })[]> {
    return this.sql<(Pick<QueryRow, 'key' | 'q'> & { top_ids: string[] })[]>`
      SELECT DISTINCT ON (q.key) q.key, q.q,
        p.card_ids[1:LEAST(coalesce(p.top_size, cardinality(p.card_ids)), ${SearchMetrics.AT})] AS top_ids
      FROM search.queries q
      JOIN search.populations p ON p.space_id = q.space_id AND p.hash = q.population_hash
      WHERE q.space_id = ${spaceId} AND q.created_at >= ${since} AND q.size > 0
      ORDER BY q.key, q.created_at DESC`;
  }

  /** 열린 루프 일 (그 일의 작업 토큰 · 관리자 · 서버 자신). 아니면 403 · 404 · 409 */
  private async openRun(actor: Actor, runId: string, kind: 'judge' | 'tune'): Promise<LoopRunRow> {
    if (!actor.mayRead(runId)) actor.assertOwnerOrSystem();
    const [run] = await this.sql<LoopRunRow[]>`SELECT * FROM search.loop_runs WHERE id = ${runId}`;
    if (!run || (actor.spaceId !== null && run.space_id !== actor.spaceId))
      throw new NotFound('루프 일이 없어요');
    if (run.kind !== kind) throw new Forbidden('run', '이 루프 일의 도구가 아니에요');
    if (run.status !== 'open') throw new Conflict('이미 끝난 루프 일이에요');
    return run;
  }

  private static batchOf(run: Pick<LoopRunRow, 'batch'>): JudgeBatchLine[] {
    return Array.isArray(run.batch) ? (run.batch as JudgeBatchLine[]) : [];
  }
}
