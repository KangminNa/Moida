import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HandoffInput } from './handoff.input';
import { HandoffQuery } from './handoff.query';
import type { HandoffListView, HandoffSavedView } from './handoff.view';
import { RoomIdInput } from './room.input';
import { RoomService } from './room.service';

// 넘겨주기 (H, docs/작업장.md 18.3). 관리자만
//   GET  api/rooms/:id/handoffs → { received, sent }
//   POST api/rooms/:id/handoffs { requestId, itemVersionId, toRoomId, note? } → 201.
//        그 작업의 판이 아니거나 받는 작업이 없으면 404, 다른 프로젝트 · 보관한 작업 · 같은 작업 422. 같은 판 · 같은 작업은 처음 것
@Controller('api/rooms/:id/handoffs')
export class HandoffController {
  constructor(
    private readonly query: HandoffQuery,
    private readonly service: RoomService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HandoffListView> {
    return this.query.list(actor, RoomIdInput.from(id).id);
  }

  @Post()
  create(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HandoffSavedView> {
    return this.service.handOff(actor, HandoffInput.from(id, body));
  }
}
