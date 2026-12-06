import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { HandoffInput } from './handoff.input';
import type { HandoffSavedView } from './handoff.view';
import { CreateRoomInput, ProjectRoomsInput } from './room.input';
import { RoomQuery } from './room.query';
import { RoomService } from './room.service';
import type { RoomView, ToolRoomListView } from './room.view';

// Moda 에이전트가 프로젝트의 작업을 보고 여는 도구 (C2, docs/작업장.md 17.4). 설명 · 칸 설명은 workshop.tools.ko.json에

/** 프로젝트의 보관하지 않은 작업 */
@Injectable()
export class ProjectRoomsTool extends BaseTool {
  readonly name = 'project_rooms';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { project_id: { type: 'string', format: 'uuid' } },
    required: ['project_id'],
  };

  constructor(private readonly query: RoomQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolRoomListView> {
    return this.query.forProject(actor, ProjectRoomsInput.from(raw));
  }
}

/** 프로젝트에 작업 열기 (Moda 에이전트만, 하루 10개) */
@Injectable()
export class RoomOpenTool extends BaseTool {
  readonly name = 'room_open';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      project_id: { type: 'string', format: 'uuid' },
      kind: { type: 'string', enum: ['design', 'code', 'browser'] },
      name: { type: 'string', maxLength: 200 },
      goal: { type: 'string', maxLength: 2000 },
      site_id: { type: 'string', format: 'uuid' },
      from_version_id: { type: 'string', format: 'uuid' },
      note: { type: 'string', maxLength: 500 },
    },
    required: ['request_id', 'project_id', 'kind', 'name'],
  };

  constructor(private readonly service: RoomService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<RoomView> {
    return this.service.openByAgent(actor, CreateRoomInput.fromTool(raw));
  }
}

/** 프로젝트의 한 작업에서 다른 작업으로 결과물 버전 하나를 넘기기 (Moda 에이전트만, H) */
@Injectable()
export class RoomHandoffTool extends BaseTool {
  readonly name = 'room_handoff';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      from_room_id: { type: 'string', format: 'uuid' },
      item_version_id: { type: 'string', format: 'uuid' },
      to_room_id: { type: 'string', format: 'uuid' },
      note: { type: 'string', maxLength: 500 },
    },
    required: ['request_id', 'from_room_id', 'item_version_id', 'to_room_id'],
  };

  constructor(private readonly service: RoomService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<HandoffSavedView> {
    return this.service.handOffByAgent(actor, HandoffInput.fromTool(raw));
  }
}
