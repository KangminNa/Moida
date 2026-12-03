import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ProposeLessonInput } from './skill-lesson.input';
import { SkillLessonService } from './skill-lesson.service';
import type { LessonProposedView } from './skill-lesson.view';

// propose_lesson (Moida 2 S4c, 작업 토큰): 일에서 배운 것을 그 스킬의 교훈 한 줄로 낸다. 같은 교훈이 두 번 나오면
// 쓰는 줄이 되어 다음 일부터 SKILL.md의 "## 교훈"에 얹힌다. 일은 기다리지 않는다
@Injectable()
export class ProposeLessonTool extends BaseTool {
  readonly name = 'propose_lesson';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      skill: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}$' },
      body: { type: 'string', maxLength: 600 },
      replaces: {
        type: 'array',
        items: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}/L[1-9][0-9]{0,5}$' },
        maxItems: ProposeLessonInput.REPLACES_MAX,
      },
    },
    required: ['skill', 'body'],
  };

  constructor(private readonly lessons: SkillLessonService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<LessonProposedView> {
    const { lesson, merged } = await this.lessons.propose(actor, ProposeLessonInput.from(raw));
    return lesson.proposedView(merged);
  }
}
