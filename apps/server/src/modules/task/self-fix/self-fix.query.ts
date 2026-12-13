import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { TaskStates } from '../task/task-states.policy';
import type { ProjectRow, TaskRow } from '../task.tables';
import { SelfFixPolicy } from './self-fix.policy';

// Moida 고치기의 읽기 (2026-12-12, 서버 자신만): 고치기를 켠 프로젝트, 고치기 일의 수 · 이미 연 요청, 실패한 일의 종류
@Injectable()
export class SelfFixQuery extends BaseQuery {
  /** 고치기를 켠 보관하지 않은 프로젝트 (공간마다 하나) */
  async projects(actor: Actor): Promise<readonly Pick<ProjectRow, 'id' | 'space_id'>[]> {
    actor.assertOwnerOrSystem();
    return this.sql<Pick<ProjectRow, 'id' | 'space_id'>[]>`
      SELECT id, space_id FROM task.projects WHERE self_fix AND archived_at IS NULL`;
  }

  /** 열린 고치기 일 수 */
  async open(actor: Actor, spaceId: string): Promise<number> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.tasks
       WHERE space_id = ${spaceId} AND kind = ${SelfFixPolicy.KIND}
         AND status = ANY(${[...TaskStates.OPEN]}::text[])`;
    return row?.n ?? 0;
  }

  /** since 뒤에 연 고치기 일 수 (하루 한도) */
  async since(actor: Actor, spaceId: string, since: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.tasks
       WHERE space_id = ${spaceId} AND kind = ${SelfFixPolicy.KIND} AND created_at >= ${since}`;
    return row?.n ?? 0;
  }

  /** 이미 일이 있는 요청 id */
  async asked(actor: Actor, spaceId: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
    actor.assertOwnerOrSystem();
    if (ids.length === 0) return new Set();
    const rows = await this.sql<Pick<TaskRow, 'request_id'>[]>`
      SELECT request_id FROM task.tasks
       WHERE space_id = ${spaceId} AND request_id = ANY(${[...ids]}::text[])`;
    return new Set(rows.map((r) => r.request_id ?? ''));
  }

  /** 일의 종류 (없으면 null) */
  async kindOf(actor: Actor, spaceId: string, taskId: string): Promise<string | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<TaskRow, 'kind'>[]>`
      SELECT kind FROM task.tasks WHERE space_id = ${spaceId} AND id = ${taskId}`;
    return row?.kind ?? null;
  }
}
