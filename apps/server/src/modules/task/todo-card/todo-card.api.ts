import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ActTodoInput, StartTodoInput, TodoCardsInput } from './todo-card.input';
import { TodoCardQuery } from './todo-card.query';
import { TodoCardService } from './todo-card.service';
import { TodoCardChangedView, type TodoCardListView } from './todo-card.view';

// 할 일 카드 (2026-12-27, docs/허브.md 8q장): 대화의 답 아래와 진행판. 읽기는 팀 전체, 누르기는 그 대화의 주인
@Controller('api/todo-cards')
export class TodoCardController {
  constructor(
    private readonly query: TodoCardQuery,
    private readonly service: TodoCardService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<TodoCardListView> {
    return this.query.list(actor, TodoCardsInput.from(query));
  }

  /** 새 대화로 시작 { version, folder?, copy? } */
  @Post(':id/start')
  @HttpCode(200)
  async start(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TodoCardChangedView> {
    const card = await this.service.start(actor, StartTodoInput.from(id, body));
    return new TodoCardChangedView(card.id, card.version, card.startedChatId);
  }

  /** 안 함 · 끝냄 · 되돌리기 { version, action: drop · finish · reopen } */
  @Patch(':id')
  async act(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TodoCardChangedView> {
    const card = await this.service.act(actor, ActTodoInput.from(id, body));
    return new TodoCardChangedView(card.id, card.version, card.startedChatId);
  }
}
