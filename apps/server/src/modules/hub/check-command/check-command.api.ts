import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { CheckCommandInput, CheckCommandSaveInput } from './check-command.input';
import { CheckCommandQuery } from './check-command.query';
import { CheckCommandService } from './check-command.service';
import type { CheckCommandView } from './check-command.view';

// 폴더마다의 준비 · 테스트 명령 (O4c, docs/허브.md 5u). 관리자만
@Controller('api/hubs/:id/check-command')
export class CheckCommandController {
  constructor(
    private readonly query: CheckCommandQuery,
    private readonly service: CheckCommandService,
  ) {}

  @Get()
  get(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<CheckCommandView> {
    return this.query.get(actor, CheckCommandInput.from(id, query));
  }

  @Put()
  save(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<CheckCommandView> {
    return this.service.save(actor, CheckCommandSaveInput.from(id, body));
  }
}
