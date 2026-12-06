import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { PutInput, RoomLookInput } from './item.input';
import { ItemQuery } from './item.query';
import { ItemService } from './item.service';
import type { ItemPutView, ItemView, RoomWorkView } from './item.view';
import { ItemFiles } from './item-files.policy';

// 에이전트의 작업 도구 (docs/작업장.md 12.6, W1b-3). 작업 토큰이 가리키는 작업(대화의 room_id · 일의 payload.room_id)에만 열린다.
// 설명 · 칸 설명은 workshop.tools.ko.json에

/** 그 일의 작업 보기 */
@Injectable()
export class RoomTool extends BaseTool {
  readonly name = 'room';
  readonly scope = Actor.AGENT;
  /** 회원의 AI(W3d)도: 토큰이 열린 작업 하나에서 */
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { item_id: { type: 'string', format: 'uuid' } },
  };

  constructor(private readonly query: ItemQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<RoomWorkView | ItemView> {
    return this.query.forWork(actor, RoomLookInput.from(raw));
  }
}

/** 새 결과물이나 새 판 올리기. 이미 있는 글에는 제안 (W3e-1) */
@Injectable()
export class RoomPutTool extends BaseTool {
  readonly name = 'room_put';
  readonly scope = Actor.AGENT;
  /** 회원의 AI(W3d)도: 토큰이 열린 작업 하나에서 */
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      item_id: { type: 'string', format: 'uuid' },
      title: { type: 'string', maxLength: ItemFiles.NAME_MAX },
      body: { type: 'string', maxLength: 200_000 },
      output_id: { type: 'string', format: 'uuid' },
      note: { type: 'string', maxLength: 300 },
      review_id: { type: 'string', format: 'uuid' },
      link: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['pull_request', 'preview', 'branch'] },
          url: { type: 'string', maxLength: 2000 },
          state: { type: 'string', enum: ['open', 'merged', 'closed', 'ready', 'failed'] },
        },
        required: ['kind', 'url'],
      },
    },
  };

  constructor(private readonly service: ItemService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ItemPutView> {
    return this.service.put(actor, PutInput.from(raw));
  }
}
