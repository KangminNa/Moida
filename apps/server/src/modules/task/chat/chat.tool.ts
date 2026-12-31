import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { TaskRefs } from '../task/task-refs.policy';
import { CHAT_KIND } from '../task.tables';
import { Chat } from './chat';
import { AskAgentInput, StopAgentInput } from './chat-ask.input';
import { ChatAskService } from './chat-ask.service';
import { ChatRival } from './chat-rival.policy';
import type { AskedView, StoppedAgentView } from './chat-update.view';

// 내 컴퓨터의 AI 도구가 서버 팀에 일을 맡기는 MCP 도구 (기기 권한 delegate, 관리자가 기기 메뉴에서 켠다, 2026-11-14).
// 메시지 하나 = 콘솔의 대화와 같은 회차 작업 하나 (일하는 중이면 덧붙인 말). 받는 쪽은 늘 대표 (O-2).
// 기본은 기다리지 않는다: 답 · 소식은 agent_updates로. wait_seconds(0~25)를 주면 그 안에 온 답을 answer로 함께 (2026-11-27).
// 결재(승인 · 반려)는 콘솔에서만 한다.

/** ask_agent: 서버 팀(대표)에게 메시지를 보낸다 */
@Injectable()
export class AskAgentTool extends BaseTool {
  readonly name = 'ask_agent';
  override readonly team = true;
  readonly scope = Actor.DELEGATE;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      request_id: {
        type: 'string',
        maxLength: 200,
      },
      message: { type: 'string', maxLength: Chat.MESSAGE_MAX },
      chat_id: {
        type: 'string',
        format: 'uuid',
      },
      goal: { type: 'string', maxLength: Chat.GOAL_MAX },
      project: { type: 'string', maxLength: 400 },
      deliver: { type: 'string', enum: ['html', 'browser', 'code'] },
      wait_seconds: { type: 'integer', minimum: 0, maximum: AskAgentInput.WAIT_MAX },
      redirect: { type: 'boolean' },
      work_dir: { type: 'string', maxLength: 600 },
      copy: { type: 'boolean' },
      from: { type: 'string', enum: [...AskAgentInput.FROM] },
      kind: { type: 'string', enum: [...CHAT_KIND] },
      rivals: {
        type: 'array',
        maxItems: ChatRival.MAX,
        items: {
          type: 'object',
          properties: {
            engine: { type: 'string', maxLength: 40 },
            model: { type: 'string', maxLength: 80 },
          },
          required: ['engine'],
        },
      },
      images: {
        type: 'array',
        maxItems: TaskRefs.PHOTOS_MAX,
        items: {
          type: 'object',
          properties: { id: { type: 'string', format: 'uuid' } },
          required: ['id'],
        },
      },
      model: { type: 'string', maxLength: 80 },
      effort: { type: 'string', maxLength: 20 },
    },
    required: ['request_id', 'message'],
  };

  constructor(private readonly asks: ChatAskService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<AskedView> {
    return this.asks.askWaiting(actor, AskAgentInput.from(raw));
  }
}

/** stop_agent: 맡긴 대화 하나의 도는 일을 멈춘다 (앱의 멈춤 단추) */
@Injectable()
export class StopAgentTool extends BaseTool {
  readonly name = 'stop_agent';
  override readonly team = true;
  readonly scope = Actor.DELEGATE;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: { chat_id: { type: 'string', format: 'uuid' } },
    required: ['chat_id'],
  };

  constructor(private readonly asks: ChatAskService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<StoppedAgentView> {
    return this.asks.stop(actor, StopAgentInput.from(raw).chatId);
  }
}
