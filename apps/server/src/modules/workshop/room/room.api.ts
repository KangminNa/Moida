import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { CreateRoomInput, EditRoomInput, RoomIdInput, RoomListInput } from './room.input';
import { RoomQuery } from './room.query';
import { RoomService } from './room.service';
import type { RoomDetailView, RoomListView, RoomView } from './room.view';

// 작업 (docs/작업장.md 12.4). 관리자만
//   GET   api/rooms?project=   → { items }
//   POST  api/rooms            { requestId, kind: blog · design, name, goal?, projectId? } → 201. 없는 프로젝트 404
//   GET   api/rooms/:id        → { room, grants, joinLink }
//   PATCH api/rooms/:id        { version, name?, goal?, projectId?, archived? }. 낡은 version 409
@Controller('api/rooms')
export class RoomController {
  constructor(
    private readonly query: RoomQuery,
    private readonly service: RoomService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<RoomListView> {
    return this.query.list(actor, RoomListInput.from(raw));
  }

  @Post()
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<RoomView> {
    return this.service.create(actor, CreateRoomInput.from(body));
  }

  @Get(':id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RoomDetailView> {
    return this.query.one(actor, RoomIdInput.from(id).id);
  }

  @Patch(':id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomView> {
    return this.service.edit(actor, EditRoomInput.from(id, body));
  }
}
