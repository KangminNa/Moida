import { Controller, Get, Param } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { WorkspaceIdInput } from '../workspace/workspace.input';
import { CheckQuery } from './check.query';
import type { CheckView } from './check.view';

// 사본 하나의 마지막 테스트 (O4c, docs/허브.md 5u). 관리자만. 다시 돌리기는 후보들을 함께: POST /api/chats/:id/rivals/:turn/check
@Controller('api/workspaces/:id/check')
export class CheckController {
  constructor(private readonly query: CheckQuery) {}

  @Get()
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<CheckView> {
    return this.query.one(actor, WorkspaceIdInput.from(id).id);
  }
}
