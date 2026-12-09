import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { Task } from '../task/task';
import { TaskStates } from '../task/task-states.policy';
import type { ProjectIdInput } from './project.input';
import { ProjectQuery } from './project.query';
import {
  type ActivityApproval,
  type ActivityNode,
  type ActivityUpdate,
  ProjectActivityView,
} from './project-activity.view';

// 프로젝트 작업공간의 지금 (콘솔 K2a, docs/작업장.md 19.4, 관리자만): 작업마다 도는 일 · 맡은 에이전트 · 마지막 소식 · 계획 · 기다리는 승인.
// 일의 작업은 TaskRoomQuery.roomOf와 같은 규칙이다: 가장 가까운 payload.room_id, 없으면 맨 위 대화의 room_id,
// 작업장 범위 대화(room_only)면 늘 그 대화의 작업. 여기서는 위에서 아래로 물려준다 (프로젝트 일 전체를 한 번에 읽으려고)
@Injectable()
export class ProjectActivityQuery extends BaseQuery {
  /** 소식 가운데 "지금 하는 일"로 보일 종류 (답 · 덧붙인 말 · 질문은 대화의 것) */
  static readonly NOW_KINDS = [
    'progress',
    'decision',
    'member_done',
    'member_failed',
    'routed',
    'review',
  ] as const;

  constructor(
    db: Database,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  async activity(actor: Actor, req: ProjectIdInput): Promise<ProjectActivityView> {
    const project = await this.projects.rowOfOwner(actor, req.id);
    const { space_id: space, id } = project;
    const nodes = await this.sql<ActivityNode[]>`
      WITH RECURSIVE roots AS (
        SELECT t.id, t.parent_id, t.status, t.agent_id, t.title, t.payload, t.created_at,
          0 AS depth, coalesce(c.room_only, false) AS only,
          CASE WHEN c.room_only THEN c.room_id::text
            ELSE coalesce(
              CASE WHEN t.payload->>'room_id' ~ '^[0-9a-f-]{36}$' THEN t.payload->>'room_id' END,
              c.room_id::text)
          END AS room
        FROM task.tasks t
        LEFT JOIN task.chats c ON c.space_id = t.space_id AND c.deleted_at IS NULL
          AND c.id::text = t.payload->'chat'->>'chatId'
        LEFT JOIN task.schedules s ON s.id::text = t.payload->'schedule'->>'id'
        LEFT JOIN task.work_items w ON w.id::text = t.payload->>'work_item_id'
        WHERE t.space_id = ${space} AND t.parent_id IS NULL AND t.deleted_at IS NULL
          AND t.status = ANY(${[...TaskStates.OPEN]}::text[])
          AND (c.project_id = ${id} OR s.project_id = ${id} OR w.project_id = ${id})
      ), tree AS (
        SELECT * FROM roots
        UNION ALL
        SELECT t.id, t.parent_id, t.status, t.agent_id, t.title, t.payload, t.created_at,
          tree.depth + 1, tree.only,
          CASE WHEN tree.only THEN tree.room
            ELSE coalesce(
              CASE WHEN t.payload->>'room_id' ~ '^[0-9a-f-]{36}$' THEN t.payload->>'room_id' END,
              tree.room)
          END
        FROM task.tasks t JOIN tree ON t.parent_id = tree.id
        WHERE tree.depth < 10 AND t.deleted_at IS NULL
      )
      SELECT id, room, parent_id, depth, status, agent_id, title, payload->'plan' AS plan, created_at
      FROM tree WHERE room IS NOT NULL`;
    if (nodes.length === 0) return new ProjectActivityView([], new Map(), [], []);
    const ids = nodes.map((n) => n.id);
    const agents = [...new Set(nodes.flatMap((n) => (n.agent_id ? [n.agent_id] : [])))];
    const [agentRows, updates, approvals] = await Promise.all([
      this.sql<{ id: string; name: string; lead: boolean }[]>`
        SELECT id, name, lead FROM task.agents WHERE space_id = ${space} AND id = ANY(${agents}::uuid[])`,
      this.sql<ActivityUpdate[]>`
        SELECT DISTINCT ON (task_id) task_id, text, created_at FROM task.chat_updates
        WHERE space_id = ${space} AND task_id = ANY(${ids}::uuid[])
          AND kind IN ${this.sql(ProjectActivityQuery.NOW_KINDS)}
        ORDER BY task_id, created_at DESC, n DESC`,
      this.sql<ActivityApproval[]>`
        SELECT id, task_id, action, target_kind, target_id, version, note, created_at
        FROM task.approvals
        WHERE space_id = ${space} AND status = 'pending' AND task_id = ANY(${ids}::uuid[])
        ORDER BY created_at, id`,
    ]);
    return new ProjectActivityView(
      nodes,
      new Map(agentRows.map((r) => [r.id, { name: r.name, lead: r.lead }])),
      updates,
      approvals,
    );
  }
}
