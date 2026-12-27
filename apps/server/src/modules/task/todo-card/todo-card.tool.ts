import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { TodoCard } from './todo-card';
import { OfferTodosInput } from './todo-card.input';
import { TodoCardService } from './todo-card.service';
import type { TodosOfferedView } from './todo-card.view';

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
