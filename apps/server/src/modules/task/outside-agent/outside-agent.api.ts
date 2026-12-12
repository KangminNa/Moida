import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { CreateOutsideAgentInput, UpdateOutsideAgentInput } from './outside-agent.input';
import { OutsideAgentQuery } from './outside-agent.query';
import { OutsideAgentService } from './outside-agent.service';
import type { OutsideAgentListView, OutsideAgentView } from './outside-agent.view';

// 바깥 에이전트 API (2026-12-11 O1, 관리자만, docs/API설계.md)
//   GET   api/outside-agents       → 목록 (지금 쓸 길 · 최근 24시간에 맡은 수)
//   POST  api/outside-agents       { requestId, name, tool, service, …길 } → 에이전트와 함께 만든다
//   PATCH api/outside-agents/:id   { version, …칸 } → 길 · 브라우저 스위치 · 비공개 허락 · 하루 한도
@Controller('api/outside-agents')
export class OutsideAgentController {
  constructor(
    private readonly query: OutsideAgentQuery,
    private readonly service: OutsideAgentService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<OutsideAgentListView> {
    return this.query.list(actor);
  }

  @Post()
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<OutsideAgentView> {
    return this.service.create(actor, CreateOutsideAgentInput.from(body));
  }

  @Patch(':id')
  update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<OutsideAgentView> {
    return this.service.update(actor, UpdateOutsideAgentInput.from(id, body));
  }
}
