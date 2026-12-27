import { TodoCardController } from './todo-card/todo-card.api';
import { TodoCardQuery } from './todo-card/todo-card.query';
import { TodoCardService } from './todo-card/todo-card.service';

// 할 일 카드 (2026-12-27, docs/허브.md 8q장)를 모듈에 잇는다 (task.module이 길어지지 않게 따로)
// biome-ignore lint/complexity/noStaticOnlyClass: 모듈에 펼치는 목록 한 곳
export class TaskTodos {
  static readonly PROVIDERS = [TodoCardQuery, TodoCardService] as const;
  static readonly CONTROLLERS = [TodoCardController] as const;
}
