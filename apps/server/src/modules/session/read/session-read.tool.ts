import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { SessionPlanService } from '../plan/session-plan.service';
import { LINE_ROLE, SESSION_ORIGIN, SESSION_TOOL, TURN_TARGET_VERB } from '../session.tables';
import {
  SessionFindInput,
  SessionOutlineInput,
  SessionReadInput,
  SessionTarget,
  SessionTrailInput,
} from './session-read.input';
import { SessionReadQuery } from './session-read.query';
import type {
  SessionFindView,
  SessionLinesView,
  SessionOutlineView,
  SessionTrailView,
} from './session-read.view';
import { SessionTurnQuery } from './session-turn.query';

// 당겨 읽기 MCP 도구 (S1c). 설명 · 칸 설명은 session.tools.ko.json에. 읽기만.
// Moda(작업 토큰)와 memory 권한을 켠 기기(내 AI 도구, B1)가 부른다

/** session_find: 공간의 세션 찾기 (제목 · 폴더 · 브랜치 · 줄 본문, 신호로 거르기) */
@Injectable()
export class SessionFindTool extends BaseTool {
  readonly name = 'session_find';
  override readonly team = true;
  readonly scope = Actor.MEMORY;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      query: { type: 'string', minLength: 1, maxLength: SessionFindInput.QUERY_MAX },
      target: { type: 'string', minLength: 3, maxLength: SessionTarget.MAX + 20 },
      tool: { type: 'string', enum: [...SESSION_TOOL] },
      origin: { type: 'string', enum: [...SESSION_ORIGIN] },
      signal: {
        type: 'string',
        enum: [
          'tool_error',
          'denied',
          'hook_block',
          'hook_note',
          'interrupted',
          'compact',
          'files_changed',
          'api_error',
        ],
      },
      chat_id: { type: 'string', format: 'uuid' },
      cwd: { type: 'string', minLength: 1, maxLength: 500 },
      since: { type: 'string', format: 'date-time' },
      limit: { type: 'integer', minimum: 1, maximum: SessionFindInput.LIMIT_MAX },
    },
  };

  constructor(private readonly query: SessionReadQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionFindView> {
    return this.query.find(actor, SessionFindInput.fromTool(raw));
  }
}

/** session_outline: 세션의 목차 (사람 말 · 요약 · 신호 줄의 자리, 하위 세션) */
@Injectable()
export class SessionOutlineTool extends BaseTool {
  readonly name = 'session_outline';
  override readonly team = true;
  readonly scope = Actor.MEMORY;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { session_id: { type: 'string', format: 'uuid' } },
    required: ['session_id'],
  };

  constructor(private readonly query: SessionReadQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionOutlineView> {
    return this.query.outline(actor, SessionOutlineInput.fromTool(raw));
  }
}

/** session_read: 세션의 줄 범위 (200줄 · 6만 자까지, 나머지는 nextSeq부터). from: "resume"이면 마지막 compact 요약부터 */
@Injectable()
export class SessionReadTool extends BaseTool {
  readonly name = 'session_read';
  override readonly team = true;
  readonly scope = Actor.MEMORY;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      session_id: { type: 'string', format: 'uuid' },
      from_seq: { type: 'integer', minimum: 1 },
      from: { type: 'string', enum: [SessionReadInput.RESUME] },
      to_seq: { type: 'integer', minimum: 1 },
      roles: { type: 'array', items: { type: 'string', enum: [...LINE_ROLE] }, maxItems: 5 },
    },
    required: ['session_id'],
  };

  constructor(private readonly service: SessionPlanService) {
    super();
  }

  /** 작업 토큰이면 읽은 구간을 남긴다 (C2의 본 기록) */
  handle(actor: Actor, raw: unknown): Promise<SessionLinesView> {
    return this.service.read(actor, SessionReadInput.fromTool(raw));
  }
}

/** session_trail: 대상 하나(사이트 · 저장소 · 파일 · 명령 · PR · 앱)의 이력, 세션을 가로질러 회차마다 (C1) */
@Injectable()
export class SessionTrailTool extends BaseTool {
  readonly name = 'session_trail';
  override readonly team = true;
  readonly scope = Actor.MEMORY;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      target: { type: 'string', minLength: 3, maxLength: SessionTarget.MAX + 20 },
      verb: { type: 'string', enum: [...TURN_TARGET_VERB] },
      since: { type: 'string', format: 'date-time' },
      limit: { type: 'integer', minimum: 1, maximum: SessionTrailInput.LIMIT_MAX },
    },
    required: ['target'],
  };

  constructor(private readonly query: SessionTurnQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<SessionTrailView> {
    return this.query.trail(actor, SessionTrailInput.fromTool(raw));
  }
}
