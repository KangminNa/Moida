import { Injectable } from '@nestjs/common';
import { Actor, BaseTool, type ToolAnswer } from '../../platform';
import { DesignKeepService } from '../item/design-keep.service';
import { DesignNewService } from '../item/design-new.service';
import {
  DesignApiInput,
  DesignCodeInput,
  DesignKeepInput,
  DesignLookInput,
  DesignNewInput,
} from './design.input';
import { DesignService } from './design.service';

// AI의 Penpot 디자인 도구 (docs/작업장.md 14.7, W3f-1): 그 일 · 토큰의 작업에서, 고칠 권한 이상, 사본 파일에만.
// 설명 · 칸 설명은 workshop.tools.ko.json에

/** 사본을 열고 개요 */
@Injectable()
export class RoomDesignTool extends BaseTool {
  readonly name = 'room_design';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { item_id: { type: 'string', format: 'uuid' } },
    required: ['item_id'],
  };

  constructor(private readonly service: DesignService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.service.look(actor, DesignLookInput.from(raw));
  }
}

/** 사본에서 플러그인 코드 돌리기 */
@Injectable()
export class RoomDesignCodeTool extends BaseTool {
  readonly name = 'room_design_code';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      item_id: { type: 'string', format: 'uuid' },
      code: { type: 'string', minLength: 1, maxLength: DesignCodeInput.CODE_MAX },
      note: { type: 'string', maxLength: 300 },
      review_id: { type: 'string', format: 'uuid' },
    },
    required: ['item_id', 'code'],
  };

  constructor(private readonly service: DesignService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.service.code(actor, DesignCodeInput.from(raw));
  }
}

/** Penpot 플러그인 API의 설명 */
@Injectable()
export class RoomDesignApiTool extends BaseTool {
  readonly name = 'room_design_api';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      type: { type: 'string', minLength: 1, maxLength: 100 },
      member: { type: 'string', maxLength: 100 },
    },
    required: ['type'],
  };

  constructor(private readonly service: DesignService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.service.api(actor, DesignApiInput.from(raw));
  }
}

/** 사본의 도형 하나를 그림으로 */
@Injectable()
export class RoomDesignShotTool extends BaseTool {
  readonly name = 'room_design_shot';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      item_id: { type: 'string', format: 'uuid' },
      shape_id: { type: 'string', maxLength: 100 },
    },
    required: ['item_id'],
  };

  constructor(private readonly service: DesignService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.service.shot(actor, DesignLookInput.from(raw));
  }
}

/** 사본의 보드 하나를 그림 버전으로 남기기 (G3): 시안 고르기 카드에 낼 그림 */
@Injectable()
export class RoomDesignKeepTool extends BaseTool {
  readonly name = 'room_design_keep';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      item_id: { type: 'string', format: 'uuid' },
      shape_id: { type: 'string', minLength: 1, maxLength: 100 },
      title: { type: 'string', minLength: 1, maxLength: DesignKeepInput.TITLE_MAX },
      note: { type: 'string', maxLength: 300 },
      request_id: { type: 'string', maxLength: 100 },
    },
    required: ['item_id', 'shape_id', 'title'],
  };

  constructor(private readonly service: DesignKeepService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.service.keep(actor, DesignKeepInput.from(raw));
  }
}

/** 디자인 작업에 빈 Penpot 파일 + AI 사본 만들기 (2026-12-07): 새 디자인을 HTML이 아니라 Penpot에서 */
@Injectable()
export class RoomDesignNewTool extends BaseTool {
  readonly name = 'room_design_new';
  readonly scope = Actor.AGENT;
  override readonly orScope = Actor.ROOM_AI;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', format: 'uuid' },
      name: { type: 'string', minLength: 1, maxLength: DesignNewInput.NAME_MAX },
    },
    required: ['request_id', 'name'],
  };

  constructor(private readonly service: DesignNewService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.service.create(actor, DesignNewInput.from(raw));
  }
}
