import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseQuery,
  NotFound,
  RuleViolation,
  SettingActor,
} from '../../platform';
import { TaskBrief, type TaskBriefPayload } from '../task/task-brief.policy';
import type { WorkItemRow, WorkItemSpecRow } from '../task.tables';
import type { WorkItemIdInput } from './work-item.input';
import { WorkItemSpecListView, WorkItemSpecSettingsView } from './work-item.view';
import { WorkItemSpecs } from './work-item-specs.policy';

/** 맡기려는 하위 작업 하나: 종류 · 지시서 · 고른 일감 (없으면 위 작업의 일감을 물려받는다) */
type SpecOrder = { kind: string; brief: TaskBriefPayload | null; workItemId: string | null };

type ItemSpecRow = Pick<WorkItemRow, 'id' | 'stage' | 'stages' | 'status'> & {
  spec_revision: number;
};

// 설계서 읽기 (docs/운영.md D29 · 13.3 P8): 콘솔(관리자) · 설정 바꾸기 제안의 지금 값 · 위임 전 검사 · Moda인지
@Injectable()
export class WorkItemSpecQuery extends BaseQuery {
  static readonly LIST_MAX = 50;

  /** 일감의 판들 (관리자만, 최근 것부터). 일감이 없으면 NotFound */
  async list(actor: Actor, req: WorkItemIdInput): Promise<WorkItemSpecListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.assertItem(spaceId, req.id);
    const rows = await this.sql<WorkItemSpecRow[]>`
      SELECT * FROM task.work_item_specs WHERE space_id = ${spaceId} AND work_item_id = ${req.id}
      ORDER BY revision DESC LIMIT ${WorkItemSpecQuery.LIST_MAX}`;
    return new WorkItemSpecListView(rows);
  }

  /**
   * work_item_spec은 Moda 에이전트(대표)의 맨 위 일만 쓴다: 핵심 설계를 나눈 일에 넘기지 않는다 (D29).
   * 나눠 띄운 Moda(위 작업이 있는 일, 2026-12-14)도 쓰지 못한다
   */
  async assertLead(actor: Actor): Promise<void> {
    actor.assertCan(Actor.AGENT);
    const { taskId } = AgentActor.require(actor);
    const [agent] = await this.sql<{ lead: boolean; split: boolean }[]>`
      SELECT a.lead, t.parent_id IS NOT NULL AS split FROM task.agents a
      JOIN task.tasks t ON t.id = ${taskId} AND t.space_id = a.space_id
      WHERE a.space_id = ${actor.requireSpace()} AND a.id = ${actor.id} AND a.deleted_at IS NULL`;
    if (!agent?.lead || agent.split)
      throw new RuleViolation(
        '설계서는 Moda 에이전트가 직접 써요: 막히면 ask_lead로 물어요',
      ).because('lead_only');
  }

  /**
   * 위임 전 (split): 고른 일감(P3)은 이 공간의 열린 일감이어야 하고 (물려받는 일감은 위 작업이 이미 본 것),
   * 코드 · 만들기 일에 완료 조건이 없으면 brief_required (TaskBrief.assertRequired),
   * 코드 일이 가리키는 일감(고른 것, 없으면 위 작업의 것)이 설계 단계를 거치는데
   * 개발 이후 단계이고 설계서가 없으면 spec_required (WorkItemSpecs.assertReady)
   */
  async assertDelegable(actor: Actor, orders: readonly SpecOrder[]): Promise<void> {
    actor.assertCan(Actor.AGENT);
    const spaceId = actor.requireSpace();
    const chosen = [...new Set(orders.flatMap((o) => o.workItemId ?? []))];
    const [parent] = await this.sql<{ work_item_id: string | null }[]>`
      SELECT payload->>'work_item_id' AS work_item_id FROM task.tasks
      WHERE space_id = ${spaceId} AND id = ${actor.runTask()}`;
    const inherited = parent?.work_item_id ?? null;
    const ids = [...new Set([...chosen, ...(inherited === null ? [] : [inherited])])];
    const rows =
      ids.length === 0
        ? []
        : await this.sql<ItemSpecRow[]>`
      SELECT w.id, w.stage, w.stages, w.status,
        (SELECT coalesce(max(p.revision), 0)::int FROM task.work_item_specs p
          WHERE p.work_item_id = w.id) AS spec_revision
      FROM task.work_items w
      WHERE w.space_id = ${spaceId} AND w.id = ANY(${ids}::uuid[])`;
    const open = new Set(
      rows.filter((r) => r.status !== 'done' && r.status !== 'dropped').map((r) => r.id),
    );
    if (chosen.some((id) => !open.has(id))) throw new NotFound('열린 일감을 찾을 수 없어요');
    TaskBrief.assertRequired(orders);
    const code = new Set(
      orders.filter((o) => o.kind === 'code').flatMap((o) => o.workItemId ?? inherited ?? []),
    );
    for (const r of rows)
      if (code.has(r.id)) WorkItemSpecs.assertReady(r.stages, r.stage ?? null, r.spec_revision);
  }

  /** 설정 바꾸기 제안의 지금 값 (일감이 없으면 NotFound) */
  async now(actor: Actor, id: string | null): Promise<Record<string, unknown>> {
    const spaceId = SettingActor.spaceOf(actor);
    await this.assertItem(spaceId, String(id));
    const [spec] = await this.sql<WorkItemSpecRow[]>`
      SELECT * FROM task.work_item_specs WHERE space_id = ${spaceId} AND work_item_id = ${String(id)}
      ORDER BY revision DESC LIMIT 1`;
    return WorkItemSpecSettingsView.line(String(id), spec ?? null);
  }

  /** get_settings work_item_specs: 열린 일감마다 설계서의 마지막 판 */
  async settings(actor: Actor): Promise<WorkItemSpecSettingsView> {
    const rows = await this.sql<(WorkItemSpecRow & { item_id: string })[]>`
      SELECT w.id AS item_id, p.*
      FROM task.work_items w
      LEFT JOIN LATERAL (
        SELECT * FROM task.work_item_specs s WHERE s.work_item_id = w.id
        ORDER BY s.revision DESC LIMIT 1) p ON true
      WHERE w.space_id = ${SettingActor.spaceOf(actor)} AND w.status IN ('waiting', 'active', 'review')
      ORDER BY w.updated_at DESC LIMIT 100`;
    return new WorkItemSpecSettingsView(rows);
  }

  private async assertItem(spaceId: string, id: string): Promise<void> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.work_items WHERE space_id = ${spaceId} AND id = ${id}`;
    if (!row) throw new NotFound('일감을 찾을 수 없어요');
  }
}
