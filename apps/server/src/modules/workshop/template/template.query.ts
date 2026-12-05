import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, NotFound } from '../../platform';
import { RoomQuery } from '../room/room.query';
import { templates } from '../workshop.schema';
import type { TemplateProposalRow, TemplateRow, TemplateVersionRow } from '../workshop.tables';
import { RoomTemplatesInput } from './template.input';
import {
  RoomTemplatesView,
  TemplateDetailView,
  TemplateJobLineView,
  TemplateLineView,
  TemplateListView,
  TemplateProposalView,
  TemplateToolView,
  TemplateVersionView,
} from './template.view';

/** 템플릿 행 + 함께 센 기다리는 제안 수 */
type TemplateWithPending = TemplateRow & { pending: number };

// 템플릿 읽기 (작업장 W4a, docs/작업장.md 15.1): 콘솔은 관리자만, 에이전트는 그 일의 작업이 고른 템플릿만
@Injectable()
export class TemplateQuery extends BaseQuery {
  private static readonly VERSIONS = 30;

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
  ) {
    super(db);
  }

  /** 공간의 템플릿 (보관한 것은 뒤로) */
  async list(actor: Actor): Promise<TemplateListView> {
    actor.assertOwner();
    const rows = await this.sql<TemplateWithPending[]>`
      SELECT t.*, (SELECT count(*)::int FROM workshop.template_proposals p
        WHERE p.template_id = t.id AND p.state = 'pending') AS pending
      FROM workshop.templates t WHERE t.space_id = ${actor.requireSpace()}
      ORDER BY t.archived_at IS NOT NULL, t.kind, t.name`;
    return new TemplateListView(await this.lines(rows));
  }

  /** 템플릿 하나: 버전들 · 제안들 */
  async one(actor: Actor, id: string): Promise<TemplateDetailView> {
    actor.assertOwner();
    const row = await this.row(templates, { id, space_id: actor.requireSpace() });
    if (!row) throw new NotFound('없는 템플릿이에요');
    const versions = await this.sql<TemplateVersionRow[]>`
      SELECT * FROM workshop.template_versions WHERE template_id = ${id}
      ORDER BY n DESC LIMIT ${TemplateQuery.VERSIONS}`;
    const proposals = await this.sql<(TemplateProposalRow & { room_name: string | null })[]>`
      SELECT p.*, r.name AS room_name FROM workshop.template_proposals p
      LEFT JOIN workshop.rooms r ON r.id = p.room_id
      WHERE p.template_id = ${id} ORDER BY p.state <> 'pending', p.created_at DESC LIMIT 30`;
    const pending = proposals.filter((p) => p.state === 'pending').length;
    return new TemplateDetailView(
      new TemplateLineView(row, versions[0] ?? null, pending),
      versions.map((v) => new TemplateVersionView(v)),
      proposals.map((p) => new TemplateProposalView(p, p.room_name)),
    );
  }

  /** 작업이 고른 템플릿 (콘솔). 관리자만 */
  async forRoom(actor: Actor, roomId: string): Promise<RoomTemplatesView> {
    actor.assertOwner();
    const seat = await this.rooms.seat(actor, roomId, false);
    const rows = await this.sql<TemplateWithPending[]>`
      SELECT t.*, 0 AS pending FROM workshop.room_templates rt
      JOIN workshop.templates t ON t.id = rt.template_id
      WHERE rt.room_id = ${seat.room.id} ORDER BY rt.created_at, t.name`;
    return new RoomTemplatesView(await this.lines(rows), RoomTemplatesInput.MAX);
  }

  /** 작업이 고른 템플릿 수 (보관할 때 회고를 열지, RoomService). 관리자만 */
  async pickedCount(actor: Actor, roomId: string): Promise<number> {
    actor.assertOwner();
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.room_templates
      WHERE room_id = ${roomId} AND space_id = ${actor.requireSpace()}`;
    return row?.n ?? 0;
  }

  /** 일을 빌려 줄 때 (BriefQuery.forJob): 작업이 고른 템플릿의 마지막 버전 (보관한 템플릿 · 버전 없는 것 빼고) */
  async forJob(actor: Actor, roomId: string): Promise<TemplateJobLineView[]> {
    actor.assertCan(Actor.RUN);
    const rows = await this.sql<(TemplateRow & { v: TemplateVersionRow })[]>`
      SELECT t.*, to_jsonb(v) AS v FROM workshop.room_templates rt
      JOIN workshop.templates t ON t.id = rt.template_id AND t.archived_at IS NULL
      JOIN workshop.template_versions v ON v.template_id = t.id AND v.n = t.last_n
      WHERE rt.room_id = ${roomId} ORDER BY rt.created_at, t.name`;
    return rows.map((r) => new TemplateJobLineView(r, r.v));
  }

  /** room_template 도구: 그 일의 작업이 고른 템플릿의 마지막 버전 전체 (html · css 포함). 아니면 404 */
  async forTool(actor: Actor, templateId: string): Promise<TemplateToolView> {
    actor.assertCan(Actor.AGENT);
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), false);
    const [row] = await this.sql<(TemplateRow & { v: TemplateVersionRow })[]>`
      SELECT t.*, to_jsonb(v) AS v FROM workshop.room_templates rt
      JOIN workshop.templates t ON t.id = rt.template_id
      JOIN workshop.template_versions v ON v.template_id = t.id AND v.n = t.last_n
      WHERE rt.room_id = ${seat.room.id} AND t.id = ${templateId}`;
    if (!row) throw new NotFound('이 작업이 고른 템플릿이 아니에요');
    return new TemplateToolView(row, row.v);
  }

  private async lines(rows: readonly TemplateWithPending[]): Promise<TemplateLineView[]> {
    const ids = rows.map((r) => r.id);
    const latest =
      ids.length === 0
        ? []
        : await this.sql<TemplateVersionRow[]>`
          SELECT DISTINCT ON (template_id) * FROM workshop.template_versions
          WHERE template_id = ANY(${ids}) ORDER BY template_id, n DESC`;
    const byTemplate = new Map(latest.map((v) => [v.template_id, v]));
    return rows.map((r) => new TemplateLineView(r, byTemplate.get(r.id) ?? null, r.pending));
  }
}
