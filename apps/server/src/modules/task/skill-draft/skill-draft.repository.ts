import { TableRepository } from '../../platform';
import { skillDrafts } from '../task.schema';
import type { SkillDraftRow, TaskStatus } from '../task.tables';
import { SkillDraft } from './skill-draft';

// task.skill_drafts ↔ SkillDraft (글은 고치지 않고 상태만)
export class SkillDraftRepository extends TableRepository<SkillDraftRow, SkillDraft> {
  protected readonly table = skillDrafts;
  protected readonly noun = '스킬 제안';

  protected toEntity(row: SkillDraftRow): SkillDraft {
    return SkillDraft.restore(row);
  }

  /** 같은 일 · 같은 request_id의 제안 (다시 보낸 부름은 처음 제안) */
  sameRequest(taskId: string, requestId: string): Promise<SkillDraft | null> {
    return this.findOne({ task_id: taskId, request_id: requestId });
  }

  /** 일 하나가 낸 제안 수 */
  async countFor(taskId: string): Promise<number> {
    return (await this.find({ task_id: taskId })).length;
  }

  /** 일 하나의 기다리는 쓰기 제안 (시범으로 보낼 것, 잠근다) */
  openWrites(taskId: string): Promise<readonly SkillDraft[]> {
    return this.find(
      { task_id: taskId, status: 'open', action: SkillDraft.WRITE },
      { order: ['id'], lock: true },
    );
  }

  /** 제안한 일의 상태 (받아들이는 것은 그 일이 끝난 뒤) */
  async taskStatus(taskId: string): Promise<TaskStatus | null> {
    return (await this.taskOf(taskId))?.status ?? null;
  }

  /** 끝난 일의 상태 · request_id · 결과 (스킬 시험의 판정을 읽는다) */
  async taskOf(
    taskId: string,
  ): Promise<{ status: TaskStatus; request_id: string | null; result: unknown } | null> {
    const [row] = await this.sql<
      { status: TaskStatus; request_id: string | null; result: unknown }[]
    >`
      SELECT status, request_id, result FROM task.tasks WHERE id = ${taskId}`;
    return row ?? null;
  }

  /** 스킬 시험을 맡을 검토 에이전트 (멈추지 않은 역할 에이전트 reviewer). 없으면 null */
  async checkerOf(spaceId: string): Promise<string | null> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.agents
      WHERE space_id = ${spaceId} AND preset = 'reviewer' AND status = 'active' AND deleted_at IS NULL
      LIMIT 1`;
    return row?.id ?? null;
  }
}
