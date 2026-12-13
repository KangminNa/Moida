import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, NotFound, RuleViolation, SettingActor, type Sql } from '../../platform';
import type { ProjectRow } from '../task.tables';
import type { ProjectIdInput } from './project.input';
import {
  ProjectListView,
  ProjectMapSettingsView,
  ProjectView,
  ToolProjectsView,
  ToolProjectView,
} from './project.view';

/** 일에 싣는 프로젝트 (next_jobs의 project): 대화의 프로젝트는 지도가 있는 것만, 코드 작업은 그 저장소의 프로젝트 */
export type JobProject = Pick<ProjectRow, 'id' | 'name' | 'kind' | 'map' | 'stack' | 'commands'>;

// 프로젝트 읽기 (docs/운영.md 13.2): 콘솔(관리자) · MCP projects · project(read_all: 에이전트와 연결한 AI 도구) · 일을 빌려 줄 때(러너)
@Injectable()
export class ProjectQuery extends BaseQuery {
  /** 콘솔의 프로젝트 화면 (관리자만): 보관하지 않은 프로젝트, 최근에 고친 것부터 */
  async list(actor: Actor): Promise<ProjectListView> {
    actor.assertOwner();
    const rows = await this.live(actor.requireSpace());
    return new ProjectListView(rows.map((r) => new ProjectView(r)));
  }

  /** 프로젝트 하나 (관리자만, 보관한 것도) */
  async one(actor: Actor, req: ProjectIdInput): Promise<ProjectView> {
    actor.assertOwner();
    return new ProjectView(await this.find(actor.requireSpace(), req.id, true));
  }

  /** MCP projects: 보관하지 않은 프로젝트의 머리 */
  async forTool(actor: Actor): Promise<ToolProjectsView> {
    actor.assertCan(Actor.READ_ALL);
    return new ToolProjectsView(await this.live(actor.requireSpace()));
  }

  /** MCP project: 하나의 지도 · 스택 · 명령 */
  async oneForTool(actor: Actor, req: ProjectIdInput): Promise<ToolProjectView> {
    actor.assertCan(Actor.READ_ALL);
    return new ToolProjectView(await this.find(actor.requireSpace(), req.id, false));
  }

  /** 대화를 열 때: 그 공간의 보관하지 않은 프로젝트인가 (아니면 NotFound) */
  async assertLive(actor: Actor, id: string): Promise<void> {
    actor.assertOwner();
    await this.find(actor.requireSpace(), id, false);
  }

  /**
   * 작업을 만들 때 (workshop, C): 보관하지 않은 프로젝트의 종류 · 저장소가 있는지 (아니면 NotFound).
   * 관리자와 Moda 에이전트의 작업 토큰(room_open)이 묻는다
   */
  async forRoom(actor: Actor, id: string): Promise<{ kind: string; hasRepo: boolean }> {
    if (actor.kind === 'owner') actor.assertOwner();
    else await this.assertLead(actor);
    const row = await this.find(actor.requireSpace(), id, false);
    return { kind: row.kind, hasRepo: row.repo_id !== null };
  }

  /**
   * 프로젝트 파일로 알릴 때 (workshop.item.filed, 서버 자신, 2026-12-13): 보관하지 않은 프로젝트의 이름, 없거나 보관했으면 null.
   * drive가 프로젝트 폴더를 먼저 갖출 때 쓴다 (이벤트 순서가 바뀔 수 있다)
   */
  async liveName(actor: Actor, spaceId: string, id: string): Promise<string | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<ProjectRow, 'name'>[]>`
      SELECT name FROM task.projects WHERE id = ${id} AND space_id = ${spaceId} AND archived_at IS NULL`;
    return row?.name ?? null;
  }

  /** 관리자가 보는 프로젝트 하나의 줄 (보관하지 않은 것, 화면의 자동화 · 개요) */
  async rowOfOwner(actor: Actor, id: string): Promise<ProjectRow> {
    actor.assertOwner();
    return this.find(actor.requireSpace(), id, false);
  }

  /**
   * 일을 빌려 줄 때 (next_jobs의 project): 그 일이 속한 대화(위 작업을 거슬러 맨 위 회차의 대화)의 프로젝트.
   * 대화가 프로젝트를 정하지 않았으면 그 대화의 앱의 프로젝트. 지도가 비었거나 보관했으면 null.
   * 코드 작업(payload.code.repo.id)은 그 저장소를 이은 프로젝트가 먼저고, 지도가 비어도 싣는다 (P2: 명령 · 환경 알리기)
   */
  async forJob(actor: Actor, taskId: string): Promise<JobProject | null> {
    actor.assertCan(Actor.RUN);
    const [row] = await this.sql<JobProject[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload, 0 AS step FROM task.tasks WHERE id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, t.payload, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT p.id, p.name, p.kind, p.map, p.stack, p.commands
      FROM task.tasks own
      JOIN (SELECT payload FROM up ORDER BY step DESC LIMIT 1) root ON true
      LEFT JOIN task.chats c ON c.id::text = root.payload->'chat'->>'chatId'
      JOIN task.projects p ON p.space_id = own.space_id AND p.archived_at IS NULL
        AND (
          p.repo_id::text = own.payload->'code'->'repo'->>'id'
          OR (p.map <> '' AND p.id = c.project_id)
        )
      WHERE own.id = ${taskId}
      ORDER BY (p.repo_id::text = own.payload->'code'->'repo'->>'id') DESC NULLS LAST, p.created_at
      LIMIT 1`;
    return row ?? null;
  }

  /** 그 작업의 프로젝트 id (project_map_save · 훅이 본다: forJob과 같은 줄, 지도가 비어도). 없으면 null */
  async idOfTask(actor: Actor, taskId: string): Promise<string | null> {
    return (await this.hereOf(actor, taskId))?.id ?? null;
  }

  /**
   * 그 작업의 프로젝트 (idOfTask와 같은 줄): 이름 · 종류 · 이은 저장소. Moda 회차의 next_jobs `here`(2026-12-07)가 싣는다.
   * 코드 작업은 그 저장소를 이은 프로젝트가 먼저, 아니면 맨 위 대화의 프로젝트
   */
  async hereOf(
    actor: Actor,
    taskId: string,
  ): Promise<Pick<ProjectRow, 'id' | 'name' | 'kind' | 'repo_id'> | null> {
    // 러너도 묻는다: 일을 빌려 줄 때 그 프로젝트의 훅을 싣는다 (docs/운영.md D28 · 13.5 P5)
    actor.assertCan(actor.can(Actor.RUN) ? Actor.RUN : Actor.AGENT);
    const [row] = await this.sql<Pick<ProjectRow, 'id' | 'name' | 'kind' | 'repo_id'>[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload, 0 AS step FROM task.tasks WHERE id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, t.payload, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT p.id, p.name, p.kind, p.repo_id
      FROM task.tasks own
      JOIN (SELECT payload FROM up ORDER BY step DESC LIMIT 1) root ON true
      LEFT JOIN task.chats c ON c.id::text = root.payload->'chat'->>'chatId'
      JOIN task.projects p ON p.space_id = own.space_id AND p.archived_at IS NULL
        AND (
          p.repo_id::text = own.payload->'code'->'repo'->>'id'
          OR p.id = c.project_id
        )
      WHERE own.id = ${taskId}
      ORDER BY (p.repo_id::text = own.payload->'code'->'repo'->>'id') DESC NULLS LAST, p.created_at
      LIMIT 1`;
    return row ?? null;
  }

  /** 쓰는 트랜잭션에서 본 줄 (막힌 저장을 제안으로 만들 때의 지금 값) */
  async rowOf(tx: Sql, spaceId: string, id: string): Promise<ProjectRow> {
    const [row] = await tx<ProjectRow[]>`
      SELECT * FROM task.projects WHERE space_id = ${spaceId} AND id = ${id}`;
    if (!row) throw new NotFound('프로젝트를 찾을 수 없어요');
    return row;
  }

  /** get_settings project_maps: 보관하지 않은 프로젝트의 지도 · 스택 · 명령 */
  async mapSettings(actor: Actor): Promise<ProjectMapSettingsView> {
    return new ProjectMapSettingsView(await this.live(SettingActor.spaceOf(actor)));
  }

  /** 설정 바꾸기 제안의 지금 값 (없으면 NotFound) */
  async mapNow(actor: Actor, id: string | null): Promise<Record<string, unknown>> {
    const row = await this.find(SettingActor.spaceOf(actor), String(id), false);
    return ProjectMapSettingsView.line(row);
  }

  /** 작업 토큰의 에이전트가 그 공간의 Moda 에이전트(대표)인가 (room_open, C-D4) */
  private async assertLead(actor: Actor): Promise<void> {
    actor.assertCan(Actor.AGENT);
    const [agent] = await this.sql<{ lead: boolean }[]>`
      SELECT lead FROM task.agents
      WHERE space_id = ${actor.requireSpace()} AND id = ${actor.id} AND deleted_at IS NULL`;
    if (!agent?.lead) throw new RuleViolation('작업은 Moda 에이전트만 열어요').because('room_lead');
  }

  private live(spaceId: string): Promise<ProjectRow[]> {
    return this.sql<ProjectRow[]>`
      SELECT * FROM task.projects WHERE space_id = ${spaceId} AND archived_at IS NULL
      ORDER BY updated_at DESC, id DESC`;
  }

  private async find(spaceId: string, id: string, archived: boolean): Promise<ProjectRow> {
    const [row] = await this.sql<ProjectRow[]>`
      SELECT * FROM task.projects WHERE space_id = ${spaceId} AND id = ${id}`;
    if (!row || (!archived && row.archived_at !== null))
      throw new NotFound('프로젝트를 찾을 수 없어요');
    return row;
  }
}
