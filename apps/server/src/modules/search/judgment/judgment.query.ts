import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import type { CardRow, JudgmentRow, QueryRow } from '../search.tables';
import type { JudgmentKeyInput } from './judgment.input';
import { JudgedKeyLineView, JudgedKeysView, JudgedKeyView } from './judgment.view';

/** 질문 열쇠 → (카드 → 관련도) */
export type GradeBook = ReadonlyMap<string, ReadonlyMap<string, number>>;

// 판정 읽기 (docs/검색.md 6.2 · 13c). 쓰는 관련도는 (열쇠, 카드)마다 사람 판정의 마지막, 없으면 AI의 마지막
@Injectable()
export class JudgmentQuery extends BaseQuery {
  static readonly DAYS = 30;
  private static readonly KEYS_MAX = 100;
  private static readonly CARDS = 10;

  /** 열쇠들의 쓰는 관련도 (관리자 · 서버 자신) */
  /** runId: 그 루프 일을 맡은 작업 토큰도 읽는다 (제안 일의 재료, `LoopQuery.tuneBatch`가 루프 일을 먼저 확인한다) */
  async grades(
    actor: Actor,
    spaceId: string,
    keys: readonly string[],
    runId?: string,
  ): Promise<GradeBook> {
    if (!(runId && actor.mayRead(runId))) actor.assertOwnerOrSystem();
    const book = new Map<string, Map<string, number>>();
    if (keys.length === 0) return book;
    const rows = await this.sql<Pick<JudgmentRow, 'key' | 'card_id' | 'grade'>[]>`
      SELECT DISTINCT ON (key, card_id) key, card_id, grade FROM search.judgments
      WHERE space_id = ${spaceId} AND key = ANY(${keys as string[]})
      ORDER BY key, card_id, (judged_by = 'owner') DESC, created_at DESC`;
    for (const r of rows) {
      const line = book.get(r.key) ?? new Map<string, number>();
      line.set(r.card_id, r.grade);
      book.set(r.key, line);
    }
    return book;
  }

  /** 지난 30일 물은 질문 열쇠 (많이 물은 순, 관리자) */
  async keys(actor: Actor): Promise<JudgedKeysView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const since = new Date(Date.now() - JudgmentQuery.DAYS * 86_400_000);
    const rows = await this.sql<
      (Pick<QueryRow, 'key' | 'q'> & { searches: number; judged: number; last_at: Date })[]
    >`
      SELECT k.key, k.q, k.searches, k.last_at,
        (SELECT count(DISTINCT j.card_id)::int FROM search.judgments j
         WHERE j.space_id = ${spaceId} AND j.key = k.key) AS judged
      FROM (
        SELECT key, (array_agg(q ORDER BY created_at DESC))[1] AS q, count(*)::int AS searches,
          max(created_at) AS last_at
        FROM search.queries WHERE space_id = ${spaceId} AND created_at >= ${since}
        GROUP BY key
      ) k
      ORDER BY k.searches DESC, k.last_at DESC LIMIT ${JudgmentQuery.KEYS_MAX}`;
    return new JudgedKeysView(rows.map((r) => new JudgedKeyLineView(r)));
  }

  /** 질문 하나: 마지막 모집단의 위 10장 + AI · 사람 판정 (관리자) */
  async forKey(actor: Actor, req: JudgmentKeyInput): Promise<JudgedKeyView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const key = req.key;
    const [last] = await this.sql<(Pick<QueryRow, 'q'> & { top_ids: string[] })[]>`
      SELECT q.q, p.card_ids[1:LEAST(coalesce(p.top_size, cardinality(p.card_ids)), ${JudgmentQuery.CARDS})] AS top_ids
      FROM search.queries q
      JOIN search.populations p ON p.space_id = q.space_id AND p.hash = q.population_hash
      WHERE q.space_id = ${spaceId} AND q.key = ${key}
      ORDER BY q.created_at DESC LIMIT 1`;
    if (!last) throw new NotFound('물은 적이 없는 질문이에요');
    const ids = last.top_ids ?? [];
    const cards = await this.sql<
      (Pick<CardRow, 'id' | 'kind' | 'category' | 'title' | 'line' | 'source_name'> & {
        ai: number | null;
        owner: number | null;
      })[]
    >`
      SELECT c.id, c.kind, c.category, c.title, c.line, c.source_name,
        (SELECT grade FROM search.judgments j WHERE j.space_id = ${spaceId} AND j.key = ${key}
           AND j.card_id = c.id AND j.judged_by = 'ai' ORDER BY created_at DESC LIMIT 1) AS ai,
        (SELECT grade FROM search.judgments j WHERE j.space_id = ${spaceId} AND j.key = ${key}
           AND j.card_id = c.id AND j.judged_by = 'owner' ORDER BY created_at DESC LIMIT 1) AS owner
      FROM search.cards c WHERE c.space_id = ${spaceId} AND c.id = ANY(${ids}::uuid[])`;
    const byId = new Map(cards.map((c) => [c.id, c]));
    return new JudgedKeyView(
      key,
      last.q,
      ids.flatMap((id) => {
        const c = byId.get(id);
        return c ? [c] : [];
      }),
    );
  }
}
