import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, Forbidden, NotFound } from '../../platform';
import { QuotaQuery } from '../quota/quota.query';
import { collects, topics } from '../search.schema';
import type { CollectRow, TopicRow } from '../search.tables';
import { Collect } from './collect';
import type { CollectIdInput, CollectListInput } from './collect.input';
import { CollectRepository } from './collect.repository';
import {
  CollectBriefView,
  CollectListView,
  CollectView,
  TopicListView,
  TopicView,
} from './collect.view';

/** 매일 모을 칸 하나: 주제 칸이거나, 카테고리가 없는 구독의 질문 열쇠 */
export interface DailyCell {
  readonly topicId: string | null;
  readonly category: string;
  readonly region: string;
  readonly key: string;
  readonly q: string;
}

// 수집 읽기 (docs/검색.md 13e · 17장): 관리자의 수집 · 주제 칸 목록, 수집 일의 brief, 매일 모을 칸의 차례
@Injectable()
export class CollectQuery extends BaseQuery {
  private static readonly LIST = 100;
  private static readonly KNOWN = 50;

  constructor(
    db: Database,
    private readonly quota: QuotaQuery,
  ) {
    super(db);
  }

  /** 수집 목록 + 오늘 쓴 수 (관리자) */
  async list(actor: Actor, req: CollectListInput): Promise<CollectListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const where =
      req.status === null ? { space_id: spaceId } : { space_id: spaceId, status: req.status };
    const rows = await this.rows(collects, where, {
      order: ['created_at desc'],
      limit: CollectQuery.LIST,
    });
    const today = await new CollectRepository(this.sql).openedToday(spaceId, new Date());
    const limit = (await this.quota.numbers(spaceId)).collectsDaily;
    return new CollectListView(
      rows.map((r) => new CollectView(r)),
      { ...today, limit },
    );
  }

  /** 주제 칸 목록 + 칸마다 구독한 사람 수 (관리자) */
  async topics(actor: Actor): Promise<TopicListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<(TopicRow & { subscribers: number })[]>`
      SELECT t.*, (SELECT count(DISTINCT s.reader_id)::int FROM search.subscriptions s
        WHERE s.space_id = t.space_id AND s.status = 'active' AND s.cadence <> 'once'
          AND lower(s.category) = t.category AND s.region = t.region) AS subscribers
      FROM search.topics t WHERE t.space_id = ${spaceId}
      ORDER BY (t.status = 'retired'), t.status, t.requests DESC, t.created_at DESC LIMIT 300`;
    return new TopicListView(rows.map((r) => new TopicView(r, r.subscribers)));
  }

  /** 수집 일이 받는 것 (그 수집의 작업 토큰만): 질문 · 칸 · 이미 있는 카테고리 · 이 칸의 카드 제목 · 한도 */
  async brief(actor: Actor, req: CollectIdInput): Promise<CollectBriefView> {
    if (!actor.mayRead(req.collectId))
      throw new Forbidden('collect', '이 수집의 작업 토큰이 아니에요');
    const spaceId = actor.requireSpace();
    const row = await this.row(collects, { space_id: spaceId, id: req.collectId });
    if (!row) throw new NotFound('없는 수집이에요');
    const topic = row.topic_id === null ? null : await this.row(topics, { id: row.topic_id });
    const categories = await this.sql<{ category: string }[]>`
      SELECT lower(category) AS category FROM search.cards
      WHERE space_id = ${spaceId} AND replaced_by IS NULL
      GROUP BY lower(category) ORDER BY count(*) DESC LIMIT 50`;
    const category = topic?.category ?? CollectQuery.firstCategory(row);
    const region = topic?.region ?? '';
    const known =
      category === null
        ? []
        : await this.sql<{ title: string }[]>`
      SELECT title FROM search.cards
      WHERE space_id = ${spaceId} AND replaced_by IS NULL AND lower(category) = ${category}
        AND (${region} = '' OR region IS NULL OR region LIKE ${`${region}%`})
      ORDER BY created_at DESC LIMIT ${CollectQuery.KNOWN}`;
    const saved = await new CollectRepository(this.sql).cardsOf(row.id);
    return new CollectBriefView(
      row,
      topic,
      categories.map((c) => c.category),
      known.map((k) => k.title),
      {
        cardsMax: Collect.CARDS_MAX,
        saved,
        deadline: new Date(row.created_at.getTime() + Collect.LIMIT_MS),
      },
    );
  }

  /**
   * 오늘 매일 모을 칸, 차례대로 (docs/검색.md 17장): 켠 주제 칸 ∪ 살아 있는 구독의 칸(카테고리가 없으면 질문 열쇠).
   * 구독한 사람 수 → 지난 7일 검색 수 → 요청 수. 오늘 매일 수집이 있거나 도는 칸은 뺀다
   */
  async dailyCells(actor: Actor, spaceId: string, slot: string, since: Date): Promise<DailyCell[]> {
    actor.assertOwnerOrSystem();
    return this.sql<DailyCell[]>`
      WITH subs AS (
        SELECT lower(category) AS category, region, key, min(q) AS q, count(DISTINCT reader_id)::int AS n
        FROM search.subscriptions
        WHERE space_id = ${spaceId} AND status = 'active' AND cadence <> 'once'
        GROUP BY lower(category), region, key
      ),
      cells AS (
        SELECT t.id AS "topicId", t.category, t.region, 'topic:' || t.category || ':' || t.region AS key,
               t.category AS q, coalesce((SELECT sum(n) FROM subs WHERE subs.category = t.category
                 AND subs.region = t.region), 0)::int AS subscribers, t.requests
        FROM search.topics t
        WHERE t.space_id = ${spaceId} AND t.status <> 'retired'
          AND (t.status = 'active' OR EXISTS (SELECT 1 FROM subs WHERE subs.category = t.category AND subs.region = t.region))
        UNION ALL
        SELECT NULL, subs.category, subs.region, subs.key, subs.q, subs.n, 0
        FROM subs
        WHERE NOT EXISTS (SELECT 1 FROM search.topics t WHERE t.space_id = ${spaceId}
          AND t.category = subs.category AND t.region = subs.region AND t.status <> 'retired')
      )
      SELECT c."topicId", c.category, c.region, c.key, c.q FROM cells c
      WHERE NOT EXISTS (SELECT 1 FROM search.collects x WHERE x.space_id = ${spaceId}
        AND ((c."topicId" IS NOT NULL AND x.topic_id = c."topicId")
          OR (c."topicId" IS NULL AND x.topic_id IS NULL AND x.key = c.key))
        AND (x.status = 'collecting' OR (x.why = 'daily' AND x.slot = ${slot})))
      ORDER BY c.subscribers DESC,
        (SELECT count(*) FROM search.queries q WHERE q.space_id = ${spaceId} AND q.created_at >= ${since}
          AND (q.key = c.key OR (c.category <> '' AND q.reading->'categories' ? c.category))) DESC,
        c.requests DESC`;
  }

  private static firstCategory(row: Pick<CollectRow, 'reading'>): string | null {
    const categories = (row.reading as { categories?: unknown }).categories;
    return Array.isArray(categories) && typeof categories[0] === 'string' ? categories[0] : null;
  }
}
