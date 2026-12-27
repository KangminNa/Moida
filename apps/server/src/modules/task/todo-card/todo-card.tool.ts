import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { TodoCard } from './todo-card';
import { ActTodoInput, OfferTodosInput, StartTodoInput } from './todo-card.input';
import { TodoCardQuery } from './todo-card.query';
import { TodoCardService } from './todo-card.service';
import { type TodoCardsOfAppView, TodoPressedView, type TodosOfferedView } from './todo-card.view';

/** todo_offer: 읽은 글에서 찾은 할 일을 카드로 저장한다. 시작은 사람이 누른다. 글은 task.tools.ko.json에 */
@Injectable()
export class TodoOfferTool extends BaseTool {
  readonly name = 'todo_offer';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      cards: {
        type: 'array',
        minItems: 1,
        maxItems: OfferTodosInput.CARDS_MAX,
        items: {
          type: 'object',
          properties: {
            add_to: { type: 'string', format: 'uuid' },
            title: { type: 'string', maxLength: TodoCard.TITLE_MAX },
            detail: { type: 'string', maxLength: TodoCard.DETAIL_MAX },
            sources: {
              type: 'array',
              maxItems: TodoCard.SOURCES_MAX,
              items: {
                type: 'object',
                properties: {
                  who: { type: 'string', maxLength: OfferTodosInput.WHO_MAX },
                  title: { type: 'string', maxLength: OfferTodosInput.SOURCE_MAX },
                },
                required: ['who', 'title'],
              },
            },
            places: {
              type: 'array',
              maxItems: TodoCard.PLACES_MAX,
              items: {
                type: 'object',
                properties: {
                  path: { type: 'string', maxLength: OfferTodosInput.PATH_MAX },
                  line: { type: 'integer', minimum: 1 },
                },
                required: ['path'],
              },
            },
          },
          required: ['detail'],
        },
      },
    },
    required: ['cards'],
  };

  constructor(private readonly todos: TodoCardService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<TodosOfferedView> {
    return this.todos.offer(actor, OfferTodosInput.from(raw));
  }
}

// 아래 셋은 Moida 앱의 화면만 쓴다 (3b): 권한 hub는 앱의 로그인에만 있어 Moda · 연결한 도구에는 목록에도 보이지 않는다.
// 새 권한을 주는 자리에서 AI가 스스로 시작하는 길이 되지 않게 orScope를 두지 않는다

/** todo_cards: 그 컴퓨터에서 할 카드. 탭이 보이는 동안 되풀이해 읽는다 */
@Injectable()
export class TodoCardsTool extends BaseTool {
  readonly name = 'todo_cards';
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  override readonly polled = true;
  override readonly team = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly todos: TodoCardQuery) {
    super();
  }

  handle(actor: Actor): Promise<TodoCardsOfAppView> {
    return this.todos.ofApp(actor);
  }
}

/** todo_start: 앱에서 시작을 눌렀다 */
@Injectable()
export class TodoStartTool extends BaseTool {
  readonly name = 'todo_start';
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  override readonly idempotent = true;
  override readonly team = true;
  readonly inputSchema = {
    properties: {
      card_id: { type: 'string', format: 'uuid' },
      version: { type: 'integer', minimum: 1 },
      folder: { type: 'string', maxLength: 500 },
      copy: { type: 'boolean' },
    },
    required: ['card_id', 'version'],
  };

  constructor(private readonly todos: TodoCardService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<TodoPressedView> {
    const card = await this.todos.start(actor, StartTodoInput.ofApp(raw));
    return new TodoPressedView(card.id, card.version, card.startedChatId);
  }
}

/** todo_act: 앱에서 안 함 · 끝냄 · 되돌리기를 눌렀다 */
@Injectable()
export class TodoActTool extends BaseTool {
  readonly name = 'todo_act';
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  override readonly team = true;
  readonly inputSchema = {
    properties: {
      card_id: { type: 'string', format: 'uuid' },
      version: { type: 'integer', minimum: 1 },
      action: { type: 'string', enum: [...TodoCard.ACTIONS] },
    },
    required: ['card_id', 'version', 'action'],
  };

  constructor(private readonly todos: TodoCardService) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<TodoPressedView> {
    const card = await this.todos.act(actor, ActTodoInput.ofApp(raw));
    return new TodoPressedView(card.id, card.version, card.startedChatId);
  }
}
