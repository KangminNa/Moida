import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, NotFound, SettingActor, type Sql } from '../../platform';
import { DraftOutputQuery } from '../output/draft-output.query';
import { Task } from '../task/task';
import { TaskStates } from '../task/task-states.policy';
import type { WorkItemRow, WorkItemSpecRow } from '../task.tables';
import type { WorkItemIdInput, WorkItemProjectInput } from './work-item.input';
import {
  ToolWorkItemsView,
  ToolWorkItemView,
  WorkItemDetailView,
  WorkItemListView,
  WorkItemSettingsView,
  type WorkItemTaskCounts,
  type WorkItemTaskRow,
  WorkItemView,
} from './work-item.view';

/** 일에 싣는 일감 (next_jobs의 work_item): 그 일의 payload.work_item_id가 가리키는 열린 일감 */
export type JobWorkItem = Pick<
  WorkItemRow,
  | 'id'
  | 'title'
  | 'kind'
  | 'status'
  | 'stage'
  | 'stages'
  | 'description'
  | 'done_when'
  | 'design_output_id'
> & {
  /** 고른 시안의 찍은 그림 (같은 작업의 `<이름>-데스크톱.png` · `-폰.png`, K3b-1: 코드 칸이 inputs/handoff/시안/에 받는다) */
  design_desktop_id: string | null;
  design_phone_id: string | null;
  /** 마지막 설계서 판 (P8): 개발 · 만들기 일은 이 설계를 따른다 */
  spec: Pick<WorkItemSpecRow, 'revision' | 'body' | 'by'> | null;
};

type CountedRow = WorkItemRow & WorkItemTaskCounts;

// 일감 읽기 (docs/운영.md 13.3): 콘솔(관리자) · MCP work_items · work_item(read_all) · 일을 빌려 줄 때(러너)
@Injectable()
export class WorkItemQuery extends BaseQuery {
  /** 프로젝트 화면의 일감 (관리자만): 열린 것 먼저, 최근에 고친 것부터. 프로젝트가 없으면 NotFound */
  async list(actor: Actor, req: WorkItemProjectInput): Promise<WorkItemListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.assertProject(spaceId, req.projectId);
    const rows = await this.counted(spaceId, req.projectId, false);
    return new WorkItemListView(rows.map((r) => new WorkItemView(r, r)));
  }

  /** 일감 하나와 걸린 일 (관리자만) */
  async one(actor: Actor, req: WorkItemIdInput): Promise<WorkItemDetailView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const row = await this.find(spaceId, req.id);
    const tasks = await this.sql<WorkItemTaskRow[]>`
      SELECT t.id, t.title, t.status, a.name AS agent_name, t.created_at
      FROM task.tasks t LEFT JOIN task.agents a ON a.id = t.agent_id
      WHERE t.space_id = ${spaceId} AND t.payload->>'work_item_id' = ${req.id}
        AND t.deleted_at IS NULL
      ORDER BY t.created_at DESC LIMIT 50`;
    const counts = await this.countsOf(spaceId, req.id);
    return new WorkItemDetailView(new WorkItemView(row, counts), tasks);
  }

  /** MCP work_items: 프로젝트의 열린 일감 (waiting · active · review) */
  async forTool(actor: Actor, req: WorkItemProjectInput): Promise<ToolWorkItemsView> {
    actor.assertCan(Actor.READ_ALL);
    const spaceId = actor.requireSpace();
    await this.assertProject(spaceId, req.projectId);
    return new ToolWorkItemsView(await this.counted(spaceId, req.projectId, true));
  }

  /** MCP work_item: 하나의 설명 · 완료 조건까지 */
  async oneForTool(actor: Actor, req: WorkItemIdInput): Promise<ToolWorkItemView> {
    actor.assertCan(Actor.READ_ALL);
    const spaceId = actor.requireSpace();
    const row = await this.find(spaceId, req.id);
    const [spec] = await this.sql<WorkItemSpecRow[]>`
      SELECT * FROM task.work_item_specs WHERE space_id = ${spaceId} AND work_item_id = ${req.id}
      ORDER BY revision DESC LIMIT 1`;
    return new ToolWorkItemView(row, spec ?? null);
  }

  /** 일을 빌려 줄 때 (next_jobs의 work_item): 그 일이 가리키는 닫히지 않은 일감. 없으면 null */
  async forJob(actor: Actor, taskId: string): Promise<JobWorkItem | null> {
    actor.assertCan(Actor.RUN);
    const [row] = await this.sql<JobWorkItem[]>`
      SELECT w.id, w.title, w.kind, w.status, w.stage, w.stages, w.description, w.done_when,
             w.design_output_id,
             (SELECT s.id FROM task.outputs s
               WHERE s.task_id = d.task_id AND s.shot AND s.deleted_at IS NULL
                 AND s.name = regexp_replace(d.name, '[.]html?$', '', 'i') || ${DraftOutputQuery.DESKTOP}
               ORDER BY s.created_at DESC LIMIT 1) AS design_desktop_id,
             (SELECT s.id FROM task.outputs s
               WHERE s.task_id = d.task_id AND s.shot AND s.deleted_at IS NULL
                 AND s.name = regexp_replace(d.name, '[.]html?$', '', 'i') || ${DraftOutputQuery.PHONE}
               ORDER BY s.created_at DESC LIMIT 1) AS design_phone_id,
             (SELECT json_build_object('revision', p.revision, 'body', p.body, 'by', p.by)
               FROM task.work_item_specs p WHERE p.work_item_id = w.id
               ORDER BY p.revision DESC LIMIT 1) AS spec
      FROM task.tasks t
      JOIN task.work_items w ON w.id::text = t.payload->>'work_item_id' AND w.space_id = t.space_id
      LEFT JOIN task.outputs d
        ON d.id = w.design_output_id AND d.space_id = w.space_id AND d.deleted_at IS NULL
      WHERE t.id = ${taskId} AND w.status NOT IN ('done', 'dropped')`;
    return row ?? null;
  }

  /** 만들 때: 그 공간의 휴지통에 없는 대화인가 (아니면 NotFound) */
  async assertChat(actor: Actor, chatId: string): Promise<void> {
    actor.assertOwner();
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.chats
      WHERE space_id = ${actor.requireSpace()} AND id = ${chatId} AND deleted_at IS NULL`;
    if (!row) throw new NotFound('대화를 찾을 수 없어요');
  }

  /** 위임할 때 (delegate_task의 work_item_id): 모두 이 공간의 열린 일감인가 (아니면 NotFound) */
  async assertOpen(actor: Actor, ids: readonly string[]): Promise<void> {
    actor.assertCan(Actor.AGENT);
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return;
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM task.work_items
      WHERE space_id = ${actor.requireSpace()} AND id = ANY(${wanted}::uuid[])
        AND status NOT IN ('done', 'dropped')`;
    if (rows.length !== wanted.length) throw new NotFound('열린 일감을 찾을 수 없어요');
  }

  /** 쓰는 트랜잭션에서 본 줄 (배포 승인을 만들 때의 지금 값) */
  async rowOf(tx: Sql, spaceId: string, id: string): Promise<WorkItemRow> {
    const [row] = await tx<WorkItemRow[]>`
      SELECT * FROM task.work_items WHERE space_id = ${spaceId} AND id = ${id}`;
    if (!row) throw new NotFound('일감을 찾을 수 없어요');
    return row;
  }

  /** get_settings work_items: 열린 일감의 지금 단계 */
  async settings(actor: Actor): Promise<WorkItemSettingsView> {
    const rows = await this.sql<WorkItemRow[]>`
      SELECT * FROM task.work_items
      WHERE space_id = ${SettingActor.spaceOf(actor)} AND status IN ('waiting', 'active', 'review')
      ORDER BY updated_at DESC LIMIT 100`;
    return new WorkItemSettingsView(rows);
  }

  /** 설정 바꾸기 제안의 지금 값 (없으면 NotFound) */
  async now(actor: Actor, id: string | null): Promise<Record<string, unknown>> {
    return WorkItemSettingsView.line(await this.find(SettingActor.spaceOf(actor), String(id)));
  }

  private counted(spaceId: string, projectId: string, openOnly: boolean): Promise<CountedRow[]> {
    return this.sql<CountedRow[]>`
      SELECT w.*,
        (SELECT count(*)::int FROM task.tasks t
          WHERE t.space_id = w.space_id AND t.payload->>'work_item_id' = w.id::text) AS tasks,
        (SELECT count(*)::int FROM task.tasks t
          WHERE t.space_id = w.space_id AND t.payload->>'work_item_id' = w.id::text
            AND t.status = ANY(${[...TaskStates.OPEN]}::text[])) AS open_tasks,
        (SELECT coalesce(max(p.revision), 0)::int FROM task.work_item_specs p
          WHERE p.work_item_id = w.id) AS spec_revision
      FROM task.work_items w
      WHERE w.space_id = ${spaceId} AND w.project_id = ${projectId}
        AND (${!openOnly} OR w.status IN ('waiting', 'active', 'review'))
      ORDER BY (w.status IN ('done', 'dropped')), w.updated_at DESC, w.id DESC
      LIMIT 200`;
  }

  private async countsOf(spaceId: string, id: string): Promise<WorkItemTaskCounts> {
    const [row] = await this.sql<WorkItemTaskCounts[]>`
      SELECT count(*)::int AS tasks,
        (count(*) FILTER (WHERE status = ANY(${[...TaskStates.OPEN]}::text[])))::int AS open_tasks,
        (SELECT coalesce(max(p.revision), 0)::int FROM task.work_item_specs p
          WHERE p.space_id = ${spaceId} AND p.work_item_id = ${id}) AS spec_revision
      FROM task.tasks WHERE space_id = ${spaceId} AND payload->>'work_item_id' = ${id}`;
    return row ?? { tasks: 0, open_tasks: 0, spec_revision: 0 };
  }

  private async assertProject(spaceId: string, projectId: string): Promise<void> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.projects WHERE space_id = ${spaceId} AND id = ${projectId}`;
    if (!row) throw new NotFound('프로젝트를 찾을 수 없어요');
  }

  private async find(spaceId: string, id: string): Promise<WorkItemRow> {
    const [row] = await this.sql<WorkItemRow[]>`
      SELECT * FROM task.work_items WHERE space_id = ${spaceId} AND id = ${id}`;
    if (!row) throw new NotFound('일감을 찾을 수 없어요');
    return row;
  }
}
