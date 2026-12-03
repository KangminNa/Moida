import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { SkillLessonService } from './skill-lesson.service';

// 교훈의 해로움 세기 (Moida 2 S4c): 관리자가 수정 요청하면 그 일이 따른 교훈마다 해로움 하나 (SkillLessonService.harm).
// 두 번 불려도 결재마다 한 번이다 (skill_lesson_marks의 근거)
@Injectable()
export class SkillLessonHarmHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['task.approval.revision_requested'];

  constructor(private readonly lessons: SkillLessonService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { approvalId } = event.data;
    if (typeof approvalId !== 'string') return;
    await this.lessons.harm(new SystemActor(), event.spaceId, approvalId);
  }
}
