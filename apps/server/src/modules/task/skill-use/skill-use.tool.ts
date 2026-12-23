import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { UseSkillInput } from './skill-use.input';
import { SkillUseService } from './skill-use.service';
import type { SkillUsedView } from './skill-use.view';

// use_skill (2026-11-28, 작업 토큰): 지시문의 "쓸 수 있는 스킬"에서 고른 스킬의 본문을 받는다. 고른 것이 그 역할의 점수가 된다
@Injectable()
export class UseSkillTool extends BaseTool {
  readonly name = 'use_skill';
  override readonly team = true;
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      name: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}$' },
    },
    required: ['name'],
  };

  constructor(private readonly uses: SkillUseService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SkillUsedView> {
    return this.uses.use(actor, UseSkillInput.from(raw));
  }
}
