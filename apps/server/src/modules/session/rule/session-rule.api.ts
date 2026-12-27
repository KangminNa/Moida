import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionRuleEditInput } from './session-rule.input';
import { SessionRuleQuery } from './session-rule.query';
import { SessionRuleService } from './session-rule.service';
import type { SessionRuleListView } from './session-rule.view';

// 되풀이된 지적의 규칙 (docs/세션.md 12장): 설정 › 규칙. 로그인한 사람이 자기 것과 팀 것을 본다
@Controller('api/session-rules')
export class SessionRuleController {
  constructor(
    private readonly query: SessionRuleQuery,
    private readonly service: SessionRuleService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<SessionRuleListView> {
    return this.query.list(actor);
  }

  /** { requestId, version, rule } 글 고치기 · { requestId, version, on } 켜고 끄기. 답은 목록 */
  @Patch(':id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SessionRuleListView> {
    return this.service.edit(actor, id, SessionRuleEditInput.from(body));
  }
}
