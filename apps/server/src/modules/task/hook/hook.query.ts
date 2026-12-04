import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, NotFound, SettingActor } from '../../platform';
import type { HookBlockRow, HookSetRow } from '../task.tables';
import { HookPanelView, HookSettingsView, JobHooksView, MoidaHooksView } from './hook.view';
import type { SourcedRule } from './hook-rules.policy';
import { HookSet } from './hook-set';

/** 승인받은 도구 호출 (작업 payload의 hook_allowed, HookAsk가 적는다) */
interface AllowedCall {
  digest: string;
}

// 훅 읽기 (docs/운영.md D28 · 13.5 P5): 프로젝트 화면 · 설정 › 훅(관리자), get_settings(제안자), 일을 빌려 줄 때(러너),
// before_tool 판단(MCP 입구, 작업 토큰)
@Injectable()
export class HookQuery extends BaseQuery {
  private static readonly BLOCKS = 20;

  /** 프로젝트 화면의 훅 칸 (관리자만) */
  async panel(actor: Actor, projectId: string): Promise<HookPanelView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [project] = await this.sql<{ commands: unknown }[]>`
      SELECT commands FROM task.projects WHERE space_id = ${spaceId} AND id = ${projectId}`;
    if (!project) throw new NotFound('프로젝트를 찾을 수 없어요');
    const sets = await this.sql<HookSetRow[]>`
      SELECT * FROM task.hook_sets
      WHERE space_id = ${spaceId} AND (project_id = ${projectId} OR project_id IS NULL)`;
    const blocks = await this.sql<HookBlockRow[]>`
      SELECT * FROM task.hook_blocks
      WHERE space_id = ${spaceId} AND project_id = ${projectId}
      ORDER BY created_at DESC, id DESC LIMIT ${HookQuery.BLOCKS}`;
    const commands =
      typeof project.commands === 'object' && project.commands !== null
        ? (project.commands as Record<string, string>)
        : {};
    return new HookPanelView(sets, blocks, commands);
  }

  /** Moida 전체 훅 (관리자만) */
  async moida(actor: Actor): Promise<MoidaHooksView> {
    actor.assertOwner();
    const [row] = await this.sql<HookSetRow[]>`
      SELECT * FROM task.hook_sets WHERE space_id = ${actor.requireSpace()} AND project_id IS NULL`;
    return new MoidaHooksView(row ?? null);
  }

  /** get_settings hook_sets: Moida 전체와 보관하지 않은 프로젝트마다 */
  async settings(actor: Actor): Promise<HookSettingsView> {
    const spaceId = SettingActor.spaceOf(actor);
    const rows = await this.sql<{ target: string; name: string; hooks: unknown }[]>`
      SELECT 'moida' AS target, 'Moida 전체' AS name,
        coalesce((SELECT hooks FROM task.hook_sets WHERE space_id = ${spaceId} AND project_id IS NULL), '{}') AS hooks
      UNION ALL
      SELECT p.id::text, p.name, coalesce(h.hooks, '{}')
      FROM task.projects p
      LEFT JOIN task.hook_sets h ON h.project_id = p.id AND h.source = 'project'
      WHERE p.space_id = ${spaceId} AND p.archived_at IS NULL`;
    return new HookSettingsView(rows);
  }

  /** 설정 바꾸기 제안의 지금 값 (target_name: moida 또는 프로젝트 id) */
  async settingNow(actor: Actor, target: string | null): Promise<Record<string, unknown>> {
    const spaceId = SettingActor.spaceOf(actor);
    const projectId = HookQuery.projectOf(target);
    if (projectId !== null) {
      const [p] = await this.sql<{ name: string }[]>`
        SELECT name FROM task.projects
        WHERE space_id = ${spaceId} AND id::text = ${projectId} AND archived_at IS NULL`;
      if (!p) throw new NotFound('프로젝트를 찾을 수 없어요');
    }
    const [row] = await this.sql<{ hooks: unknown }[]>`
      SELECT hooks FROM task.hook_sets
      WHERE space_id = ${spaceId} AND source = ${projectId === null ? 'moida' : 'project'}
        AND project_id::text IS NOT DISTINCT FROM ${projectId}`;
    return HookSettingsView.line(String(target), '', row?.hooks ?? {});
  }

  /** 일을 빌려 줄 때 (next_jobs의 hooks): Moida 전체 → 그 일의 프로젝트. 저장소 파일의 훅은 러너가 직접 읽는다 */
  async forJob(actor: Actor, spaceId: string, projectId: string | null): Promise<JobHooksView> {
    actor.assertCan(Actor.RUN);
    const rows = await this.sql<Pick<HookSetRow, 'source' | 'hooks'>[]>`
      SELECT source, hooks FROM task.hook_sets
      WHERE space_id = ${spaceId}
        AND (project_id IS NULL OR (project_id = ${projectId}::uuid AND source = 'project'))
      ORDER BY (project_id IS NOT NULL), source`;
    return new JobHooksView(rows);
  }

  /**
   * before_tool 판단에 쓸 것 (작업 토큰): 그 작업의 공간에 before_tool 규칙이 하나라도 있을 때만 프로젝트를 찾는다.
   * 규칙(Moida 전체 · 그 프로젝트 · 저장소 파일)과 이 작업에서 승인받은 호출
   */
  async gateOf(
    actor: Actor,
    projectOf: () => Promise<string | null>,
  ): Promise<{ rules: SourcedRule[]; projectId: string | null; allowed: string[] }> {
    actor.assertCan(Actor.AGENT);
    const spaceId = actor.requireSpace();
    const taskId = actor.runTask();
    if (!taskId) return { rules: [], projectId: null, allowed: [] };
    const sets = await this.sql<Pick<HookSetRow, 'source' | 'hooks' | 'project_id'>[]>`
      SELECT source, hooks, project_id FROM task.hook_sets
      WHERE space_id = ${spaceId} AND jsonb_array_length(coalesce(hooks->'before_tool', '[]')) > 0`;
    if (sets.length === 0) return { rules: [], projectId: null, allowed: [] };
    const projectId = sets.some((s) => s.project_id !== null) ? await projectOf() : null;
    const mine = sets.filter((s) => s.project_id === null || s.project_id === projectId);
    const [task] = await this.sql<{ allowed: AllowedCall[] | null }[]>`
      SELECT payload->'hook_allowed' AS allowed FROM task.tasks
      WHERE space_id = ${spaceId} AND id = ${taskId}`;
    const allowed = Array.isArray(task?.allowed) ? task.allowed.map((a) => String(a.digest)) : [];
    return { rules: HookSet.rulesOf(mine), projectId, allowed };
  }

  /** 설정의 target_name → 프로젝트 id (moida면 null) */
  static projectOf(target: string | null): string | null {
    return target === null || target === 'moida' ? null : target;
  }
}
