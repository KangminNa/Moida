import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, NotFound, RuleViolation } from '../../platform';
import type { CardFrame } from '../item/card-render.gateway';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import { templates } from '../workshop.schema';
import type {
  RoomRow,
  TemplateProposalRow,
  TemplateRow,
  TemplateVersionRow,
} from '../workshop.tables';
import { Template } from './template';
import { RoomTemplatesInput } from './template.input';
import {
  CardTemplatesView,
  RoomTemplatesView,
  TemplateDetailView,
  TemplateJobLineView,
  TemplateLineView,
  TemplateListView,
  TemplateProposalView,
  TemplateToolView,
  TemplateVersionView,
} from './template.view';
import { TemplateSlots } from './template-slots.policy';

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
      TemplateSlots.of(versions[0]?.html ?? null).slots,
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
    actor.assertCan(actor.can(Actor.ROOM_AI) ? Actor.ROOM_AI : Actor.AGENT);
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), false);
    const [row] = await this.sql<(TemplateRow & { v: TemplateVersionRow })[]>`
      SELECT t.*, to_jsonb(v) AS v FROM workshop.room_templates rt
      JOIN workshop.templates t ON t.id = rt.template_id
      JOIN workshop.template_versions v ON v.template_id = t.id AND v.n = t.last_n
      WHERE rt.room_id = ${seat.room.id} AND t.id = ${templateId}`;
    if (!row) throw new NotFound('이 작업이 고른 템플릿이 아니에요');
    return new TemplateToolView(row, row.v, TemplateSlots.of(row.v.html).slots);
  }

  /** 카드뉴스 만들기에서 고를 템플릿 (W4b): 편집 권한 이상, 보관하지 않은 · 버전 있는 · 그 프로젝트(또는 공간 전체)의 것 */
  async cardsFor(actor: Actor, roomId: string): Promise<CardTemplatesView> {
    const seat = await this.rooms.seat(actor, roomId, false);
    seat.assertMay('edit');
    const rows = await this.sql<(TemplateRow & { v: TemplateVersionRow; picked: boolean })[]>`
      SELECT t.*, to_jsonb(v) AS v, EXISTS (SELECT 1 FROM workshop.room_templates rt
        WHERE rt.room_id = ${seat.room.id} AND rt.template_id = t.id) AS picked
      FROM workshop.templates t
      JOIN workshop.template_versions v ON v.template_id = t.id AND v.n = t.last_n
      WHERE t.space_id = ${seat.room.space_id} AND t.kind = 'card' AND t.archived_at IS NULL
        AND (t.project_id IS NULL OR t.project_id = ${seat.room.project_id})
      ORDER BY picked DESC, t.name`;
    return new CardTemplatesView(
      rows.map((r) => ({
        row: r,
        v: r.v,
        picked: r.picked,
        slots: TemplateSlots.of(r.v.html).slots,
      })),
    );
  }

  /**
   * 카드뉴스를 찍을 템플릿의 마지막 버전 (W4b, docs/작업장.md 15.2). templateId가 없으면 그 결과물의 마지막 버전이 찍은 템플릿.
   * 카드뉴스가 아니거나 없으면 422 card_template, 보관 · 다른 프로젝트는 assertUsableIn의 422.
   * picked(에이전트 · 회원의 AI)면 작업이 고른 템플릿만. 자리(room)는 부르는 쪽이 RoomQuery.seat로 본 것
   */
  async cardFrame(
    actor: Actor,
    room: Readonly<Pick<RoomRow, 'id' | 'space_id' | 'project_id'>>,
    templateId: string | null,
    itemId: string | null,
    picked: boolean,
  ): Promise<{ versionId: string; frame: CardFrame; slots: TemplateSlots }> {
    if (RoomSeat.spaceOf(actor) !== room.space_id) throw new NotFound('없는 작업이에요');
    const id =
      templateId ??
      (
        await this.sql<{ id: string }[]>`
          SELECT tv.template_id AS id FROM workshop.item_versions iv
          JOIN workshop.template_versions tv ON tv.id = iv.template_version_id
          WHERE iv.item_id = ${itemId} ORDER BY iv.n DESC LIMIT 1`
      )[0]?.id;
    const [row] = id
      ? await this.sql<(TemplateRow & { v: TemplateVersionRow; picked: boolean })[]>`
          SELECT t.*, to_jsonb(v) AS v, EXISTS (SELECT 1 FROM workshop.room_templates rt
            WHERE rt.room_id = ${room.id} AND rt.template_id = t.id) AS picked
          FROM workshop.templates t
          JOIN workshop.template_versions v ON v.template_id = t.id AND v.n = t.last_n
          WHERE t.id = ${id} AND t.space_id = ${room.space_id}`
      : [];
    if (!row || row.kind !== 'card' || !row.v.html || !row.v.width || !row.v.height)
      throw new RuleViolation('카드뉴스 템플릿을 골라 주세요').because('card_template');
    const { v, picked: chosen, ...template } = row;
    Template.restore(template).assertUsableIn(room.project_id);
    if (picked && !chosen)
      throw new RuleViolation('이 작업이 고른 템플릿만 써요').because('card_template');
    return {
      versionId: v.id,
      frame: { html: v.html ?? '', css: v.css ?? '', width: v.width ?? 0, height: v.height ?? 0 },
      slots: TemplateSlots.of(v.html),
    };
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
