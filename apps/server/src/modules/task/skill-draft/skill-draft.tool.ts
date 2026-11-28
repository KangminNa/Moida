import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import { ProposeSkillInput } from './skill-draft.input';
import { SkillDraftService } from './skill-draft.service';
import type { SkillDraftView } from './skill-draft.view';

// propose_skill (2026-11-28, 작업 토큰): 새 스킬 · 있는 스킬의 새 버전 · 안 쓰는 스킬 내리기를 제안한다.
// 관리자가 그 일이 끝난 뒤 스킬 메뉴에서 받아들여야 바뀌고, 일은 기다리지 않고 계속한다
@Injectable()
export class ProposeSkillTool extends BaseTool {
  readonly name = 'propose_skill';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      action: { type: 'string', enum: ['write', 'retire'] },
      name: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}$' },
      roles: {
        type: 'array',
        items: { type: 'string', enum: [...AgentRoles.KEYS] },
        maxItems: 7,
      },
      use_when: { type: 'string', maxLength: 1024 },
      body: { type: 'string' },
      source_url: { type: 'string', maxLength: 500 },
      note: { type: 'string', maxLength: 500 },
    },
    required: ['request_id', 'name', 'use_when'],
  };

  constructor(private readonly drafts: SkillDraftService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<SkillDraftView> {
    return (await this.drafts.propose(actor, ProposeSkillInput.from(raw))).view();
  }
}
