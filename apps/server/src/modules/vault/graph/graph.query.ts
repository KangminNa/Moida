import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, NotFound } from '../../platform';
import { edges } from '../vault.schema';
import type { CategoryRow, SessionRow, WikiRow } from '../vault.tables';
import type { NeighborsInput } from './graph.input';
import { GraphEdgeView, GraphNodeView, GraphView, NeighborsView, NeighborView } from './graph.view';

// 그래프 읽기. 점과 선은 보여도 되는 것만 SQL에서 고른 뒤에 잇는다 (기획서 9장, 원칙 4·5).
//   주인      전부
//   방문자    카테고리 이름, 공개 wiki·세션
// 비공개는 흔적 없이 빠진다. 블로그 글은 그래프에 없다 (2026-12-01, 원칙 4: wiki는 참고 자료일 뿐 글과 잇지 않는다).
// 점과 선의 View는 표 한 줄이 아니라 여러 표를 이은 모양이라 여기서 칸을 골라 만든다.
@Injectable()
export class GraphQuery extends BaseQuery {
  private static readonly CATEGORY = 'category';
  private static readonly WIKI = 'wiki';
  private static readonly SESSION = 'session';
  private static readonly PARENT = 'parent';
  private static readonly CHILD = 'child';
  private static readonly PUBLIC = 'public';

  /** 주인의 그래프 */
  async owner(actor: Actor): Promise<GraphView> {
    actor.assertOwner();
    return this.build(actor, true);
  }

  /** 방문자의 그래프. 주인이 불러도 방문자가 보는 그대로다 */
  async visitors(actor: Actor): Promise<GraphView> {
    return this.build(actor, false);
  }

  /** 점 하나와 이웃 (AI 도구). 볼 수 없는 점은 없는 점과 똑같이 NotFound, 비공개 자리는 이웃으로 알리지 않는다 */
  async neighbors(actor: Actor, req: NeighborsInput): Promise<NeighborsView> {
    const full = actor.canSeePrivate();
    if (!full) actor.assertCan(Actor.READ_PUBLIC);
    const graph = await this.build(actor, full);
    const node = graph.nodes.find((n) => n.id === req.nodeId);
    if (!node) throw new NotFound('점을 찾을 수 없어요');
    return new NeighborsView(node, GraphQuery.around(graph, node));
  }

  private async build(actor: Actor, full: boolean): Promise<GraphView> {
    const [categories, wikis, sessions] = await Promise.all([
      this.categories(actor),
      this.wikis(actor, full),
      this.sessions(actor, full),
    ]);
    const categoryIds = new Set(categories.map((c) => c.node_id));
    const wikiIds = new Set(wikis.map((w) => w.node_id));
    const nodes: GraphNodeView[] = [
      ...categories.map((c) => GraphQuery.categoryNode(c)),
      ...wikis.map((w) => GraphQuery.wikiNode(w, categoryIds)),
      ...sessions.map((s) => GraphQuery.sessionNode(s, wikiIds)),
    ];
    const edges = await this.lines([...wikiIds, ...sessions.map((s) => s.node_id)]);
    return new GraphView(nodes, edges);
  }

  private categories(actor: Actor) {
    return this.sql<Pick<CategoryRow, 'node_id' | 'name'>[]>`
      SELECT c.node_id, c.name FROM vault.categories c JOIN vault.nodes n ON n.id = c.node_id
      WHERE ${this.inSpace(actor, 'c.space_id')} AND n.deleted_at IS NULL
      ORDER BY c.sort, c.name, c.node_id`;
  }

  private wikis(actor: Actor, full: boolean) {
    return this.sql<Pick<WikiRow, 'node_id' | 'title' | 'category_id' | 'visibility'>[]>`
      SELECT w.node_id, w.title, w.category_id, w.visibility
      FROM vault.wikis w JOIN vault.nodes n ON n.id = w.node_id
      WHERE ${this.inSpace(actor, 'w.space_id')} AND n.deleted_at IS NULL
        ${full ? this.sql`` : this.sql`AND w.visibility = ${GraphQuery.PUBLIC}`}
      ORDER BY w.node_id`;
  }

  private sessions(actor: Actor, full: boolean) {
    return this.sql<Pick<SessionRow, 'node_id' | 'head_title' | 'wiki_id' | 'visibility'>[]>`
      SELECT s.node_id, s.head_title, s.wiki_id, s.visibility
      FROM vault.sessions s JOIN vault.nodes n ON n.id = s.node_id
      WHERE ${this.inSpace(actor, 's.space_id')} AND n.deleted_at IS NULL
        ${full ? this.sql`` : this.sql`AND s.visibility = ${GraphQuery.PUBLIC}`}
      ORDER BY s.node_id`;
  }

  /** 지우지 않은 재료·링크 선 중 양 끝이 모두 보이는 것, id 순서 */
  private async lines(ids: readonly string[]): Promise<GraphEdgeView[]> {
    if (ids.length === 0) return [];
    const rows = await this.rows(
      edges,
      { deleted_at: null, kind: ['material', 'link'], src: ids, dst: ids },
      { columns: ['src', 'dst', 'kind'], order: ['id'] },
    );
    return rows.map((r) => new GraphEdgeView(r.src, r.dst, r.kind));
  }

  private inSpace(actor: Actor, column: string) {
    return actor.spaceId === null
      ? this.sql`TRUE`
      : this.sql`${this.sql(column)} = ${actor.spaceId}`;
  }

  private static categoryNode(r: Pick<CategoryRow, 'node_id' | 'name'>): GraphNodeView {
    return new GraphNodeView(r.node_id, GraphQuery.CATEGORY, r.name, null, null);
  }

  private static wikiNode(
    r: Pick<WikiRow, 'node_id' | 'title' | 'category_id' | 'visibility'>,
    categoryIds: ReadonlySet<string>,
  ): GraphNodeView {
    const parent = GraphQuery.within(categoryIds, r.category_id);
    return new GraphNodeView(r.node_id, GraphQuery.WIKI, r.title, parent, r.visibility);
  }

  private static sessionNode(
    r: Pick<SessionRow, 'node_id' | 'head_title' | 'wiki_id' | 'visibility'>,
    wikiIds: ReadonlySet<string>,
  ): GraphNodeView {
    const parent = GraphQuery.within(wikiIds, r.wiki_id);
    return new GraphNodeView(
      r.node_id,
      GraphQuery.SESSION,
      r.head_title ?? '',
      parent,
      r.visibility,
    );
  }

  /** 주소가 보이는 점이면 그대로, 아니면 빈 주소 (주소로 비공개 점의 id가 새지 않게) */
  private static within(ids: ReadonlySet<string>, id: string | null): string | null {
    return id !== null && ids.has(id) ? id : null;
  }

  private static around(graph: GraphView, node: GraphNodeView): readonly NeighborView[] {
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const near = (id: string, relation: string): NeighborView[] => {
      const n = byId.get(id);
      return n ? [new NeighborView(n.id, n.kind, n.label, relation)] : [];
    };
    return [
      ...(node.parent === null ? [] : near(node.parent, GraphQuery.PARENT)),
      ...graph.nodes
        .filter((n) => n.parent === node.id)
        .flatMap((n) => near(n.id, GraphQuery.CHILD)),
      ...graph.edges.flatMap((e) => {
        if (e.src === node.id) return near(e.dst, e.kind);
        return e.dst === node.id ? near(e.src, e.kind) : [];
      }),
    ];
  }
}
