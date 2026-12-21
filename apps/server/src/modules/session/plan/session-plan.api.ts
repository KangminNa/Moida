import { Controller, Get, Param, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SessionLearnQuery } from './session-learn.query';
import { SessionLinkQuery } from './session-link.query';
import { SessionPlanStatsInput, SessionRelatedInput, SessionUsesInput } from './session-plan.input';
import type {
  SessionPlanStatsView,
  SessionRelatedView,
  SessionUsesView,
} from './session-plan.view';

// 세션 화면의 C2 · C3c (docs/세션.md 10장): 대화 하나에서 Moda가 본 세션 · 세션 하나와 이어진 세션 · 계획 성적.
// SessionReadController보다 먼저 등록한다 (plan-stats · uses가 :id에 잡히지 않게)
@Controller('api/sessions')
export class SessionPlanController {
  constructor(
    private readonly links: SessionLinkQuery,
    private readonly learn: SessionLearnQuery,
  ) {}

  /** ?for=chat : 계획 성적 (C3c, 주인) */
  @Get('plan-stats')
  stats(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<SessionPlanStatsView> {
    return this.learn.stats(actor, SessionPlanStatsInput.fromQuery(query));
  }

  /** ?chat_id= : 그 대화의 계획 · 본 구간 */
  @Get('uses')
  uses(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<SessionUsesView> {
    return this.links.uses(actor, SessionUsesInput.fromQuery(query));
  }

  @Get(':id/related')
  related(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SessionRelatedView> {
    return this.links.related(actor, SessionRelatedInput.fromParam(id));
  }
}
