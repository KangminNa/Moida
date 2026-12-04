import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Forbidden, NotFound } from '../../platform';
import { ArticleView } from '../query/search.view';
import { ReaderSeat } from '../reader/reader-seat.policy';
import { articles, writes } from '../search.schema';
import type { ArticleRow, CardRow, WriteRow } from '../search.tables';
import {
  type ArticleIdInput,
  ListArticlesInput,
  type ListWritesInput,
  type WriteIdInput,
} from './article.input';
import { ArticleListView, PopulationView, WriteListView, WriteView } from './article.view';

// 글 · 글 일 읽기 (docs/검색.md 13b): 가입한 사람 · 관리자는 글과 글 일의 상태, 관리자는 글 일 목록,
// 그 글 일의 작업 토큰은 모집단(search_population). 글에는 공개 여부가 없다: 그 공간의 가입한 사람이면 모두 읽는다
@Injectable()
export class ArticleQuery extends BaseQuery {
  private static readonly WRITES = 100;

  /** 글 일의 상태 (화면이 2초마다) */
  async write(actor: Actor, req: WriteIdInput): Promise<WriteView> {
    const seat = ReaderSeat.of(actor);
    const row = await this.row(writes, { space_id: seat.spaceId, id: req.writeId });
    if (!row) throw new NotFound('글 일을 찾을 수 없어요');
    return new WriteView(row);
  }

  /** 글 일 목록 (관리자만, 최근 100개) */
  async writes(actor: Actor, req: ListWritesInput): Promise<WriteListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const status = req.status === null ? this.sql`` : this.sql`AND status = ${req.status}`;
    const rows = await this.sql<WriteRow[]>`
      SELECT * FROM search.writes WHERE space_id = ${spaceId} ${status}
      ORDER BY created_at DESC LIMIT ${ArticleQuery.WRITES}`;
    return new WriteListView(rows.map((r) => new WriteView(r)));
  }

  /** 지난 글 (20개씩, 최근 것부터) */
  async list(actor: Actor, req: ListArticlesInput): Promise<ArticleListView> {
    const seat = ReaderSeat.of(actor);
    const category = req.category === null ? this.sql`` : this.sql`AND category = ${req.category}`;
    const before = req.before === null ? this.sql`` : this.sql`AND id < ${req.before}`;
    const rows = await this.sql<
      Pick<ArticleRow, 'id' | 'key' | 'category' | 'body' | 'created_at'>[]
    >`
      SELECT id, key, category, body, created_at FROM search.articles
      WHERE space_id = ${seat.spaceId} ${category} ${before}
      ORDER BY id DESC LIMIT ${ListArticlesInput.PAGE + 1}`;
    const { items, next } = this.pageOf(rows, ListArticlesInput.PAGE, (last) => last.id);
    return new ArticleListView(items, next);
  }

  /** 글 하나 + 가리킨 카드의 출처 */
  async get(actor: Actor, req: ArticleIdInput): Promise<ArticleView> {
    const seat = ReaderSeat.of(actor);
    const row = await this.row(articles, { space_id: seat.spaceId, id: req.id });
    if (!row) throw new NotFound('글을 찾을 수 없어요');
    const sources = await this.sql<
      Pick<CardRow, 'id' | 'title' | 'url' | 'source_name' | 'category' | 'starts_on' | 'ends_on'>[]
    >`
      SELECT id, title, url, source_name, category, starts_on, ends_on FROM search.cards
      WHERE space_id = ${seat.spaceId} AND id = ANY(${row.card_ids as string[]})`;
    return new ArticleView(row, sources);
  }

  /** 모집단 (MCP search_population): 그 글 일의 작업 토큰만, 쓰는 중인 글 일만 */
  async population(actor: Actor, req: WriteIdInput): Promise<PopulationView> {
    if (actor.runTask() === null) throw new Forbidden(Actor.AGENT);
    if (!actor.mayRead(req.writeId))
      throw new Forbidden('write', '이 글 일의 작업 토큰이 아니에요');
    const spaceId = actor.requireSpace();
    const write = await this.row(writes, { space_id: spaceId, id: req.writeId });
    if (!write) throw new NotFound('글 일을 찾을 수 없어요');
    const [query] = await this.sql<{ reading: Record<string, unknown> }[]>`
      SELECT reading FROM search.queries
      WHERE space_id = ${spaceId} AND key = ${write.key} AND population_hash = ${write.population_hash}
      ORDER BY created_at DESC LIMIT 1`;
    const reading = query?.reading ?? {};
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
      SELECT c.id, c.kind, c.category, c.title, c.line, c.facts, c.region, c.starts_on, c.ends_on, c.source_name
      FROM search.populations p
      CROSS JOIN LATERAL unnest(p.card_ids) WITH ORDINALITY AS u(id, n)
      JOIN search.cards c ON c.id = u.id
      WHERE p.space_id = ${spaceId} AND p.hash = ${write.population_hash}
      ORDER BY u.n`;
    const relatedCategories = new Set(
      ((reading.related as string[] | undefined) ?? []).map((c) => c.toLowerCase()),
    );
    const top = new Set((reading.categories as string[] | undefined) ?? []);
    const relatedIds = new Set(
      cards
        .filter(
          (c) =>
            relatedCategories.has(c.category.toLowerCase()) && !top.has(c.category.toLowerCase()),
        )
        .map((c) => c.id),
    );
    const base =
      write.base_article_id === null
        ? null
        : await this.row(articles, { space_id: spaceId, id: write.base_article_id });
    const ids = new Set(cards.map((c) => c.id));
    const baseIds = new Set((base?.card_ids as string[] | undefined) ?? []);
    return new PopulationView(
      write.id,
      write.mode,
      reading,
      cards,
      relatedIds,
      base ? (base.body as Record<string, unknown>) : null,
      base
        ? {
            added: [...ids].filter((id) => !baseIds.has(id)),
            removed: [...baseIds].filter((id) => !ids.has(id)),
          }
        : null,
    );
  }
}
