import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery } from '../../platform';
import { Approval } from '../approval/approval';
import { ChatRequest } from '../chat/chat-request.policy';
import { Lessons } from '../task/lesson.policy';
import { approvals, tasks } from '../task.schema';
import type { SkillLessonRow } from '../task.tables';
import { SkillLessonListView, SkillLessonView } from './skill-lesson.view';

// 스킬 교훈의 읽기 (Moida 2 S4c): 콘솔의 교훈 목록(관리자, 스킬 화면) · 수정 요청이 가리키는 일(에이전트, 해로움 세기).
// 러너에게 얹는 줄은 SkillRepository.current가 SkillLessonRepository.forSkill로, 배우기 일에 싣는 줄은 LessonQuery.lessons
@Injectable()
export class SkillLessonQuery extends BaseQuery {
  /** 목록에 싣는 내린 줄 (스킬마다 최근 것) */
  private static readonly RETIRED_MAX = 30;

  /** 콘솔: 공간의 교훈 (스킬을 주면 그 스킬만). 쓰는 줄 · 후보 먼저, 내린 것은 최근 것만 */
  async list(actor: Actor, skill: string | null): Promise<SkillLessonListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    // UNION의 ORDER BY는 식을 받지 않아 한 번 감싼다
    const rows = await this.sql<SkillLessonRow[]>`
      SELECT * FROM (
        (SELECT * FROM task.skill_lessons
          WHERE space_id = ${spaceId} AND status <> 'retired'
            AND (${skill}::text IS NULL OR skill = ${skill}::text))
        UNION ALL
        (SELECT * FROM task.skill_lessons
          WHERE space_id = ${spaceId} AND status = 'retired'
            AND (${skill}::text IS NULL OR skill = ${skill}::text)
          ORDER BY retired_at DESC LIMIT ${SkillLessonQuery.RETIRED_MAX})
      ) l
      ORDER BY skill, status = 'retired', status = 'candidate', helpful - harmful DESC, seq`;
    return new SkillLessonListView(rows.map((r) => new SkillLessonView(r)));
  }

  /**
   * 관리자가 사람으로서 수정 요청한 결재가 가리키는 일 (해로움을 셀 일): 결재를 올린 작업, 결과 카드면 실린 마지막 회차.
   * 검수자가 돌려보낸 것(agent_decided) · 신호(로그인했어요) · 수정 요청이 아닌 것은 null
   */
  async revisedTask(actor: Actor, spaceId: string, approvalId: string): Promise<string | null> {
    actor.assertCan(Actor.RUN);
    const a = await this.row(approvals, { space_id: spaceId, id: approvalId });
    if (!a || a.status !== 'revision_requested' || a.agent_decided || a.decided_by === null)
      return null;
    if (Lessons.SKIP.includes(a.action)) return null;
    if (a.task_id !== null) return a.task_id;
    if (a.action !== Approval.CARD) return null;
    const turn = await this.row(
      tasks,
      { space_id: spaceId, request_id: ChatRequest.turn(a.target_id, a.target_version) },
      { columns: ['id'] },
    );
    return turn?.id ?? null;
  }
}
