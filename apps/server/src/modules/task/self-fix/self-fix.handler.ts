import { Injectable } from '@nestjs/common';
import {
  BaseHandler,
  type DomainEvent,
  ErrorMarkService,
  ErrorSighting,
  SystemActor,
} from '../../platform';
import { Task } from '../task/task';
import { SelfFixPolicy } from './self-fix.policy';
import { SelfFixQuery } from './self-fix.query';

// 실패한 일을 오류로 모은다 (2026-12-12, Moida 고치기): task.task.changed의 failed마다 그 일의 종류를 곳으로,
// 실패 까닭(error)을 지운 글로 platform.error_marks에 남긴다. 바깥 탓인 확인 · 로그인과 고치기 일 자신은 뺀다.
// 같은 종류 · 같은 까닭은 한 줄로 세기만 해서 두 번 불려도 결과가 거의 같다 (count만 오른다)
@Injectable()
export class SelfFixHandler extends BaseHandler {
  constructor(
    private readonly query: SelfFixQuery,
    private readonly marks: ErrorMarkService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const taskId = event.text('taskId');
    const space = event.spaceId;
    if (taskId === null || space === null || event.text('status') !== Task.FAILED) return;
    const actor = new SystemActor();
    const kind = await this.query.kindOf(actor, space, taskId);
    if (!SelfFixPolicy.notes(kind)) return;
    const text = event.text('error') ?? '';
    await this.marks.note(
      actor,
      ErrorSighting.fromText('task', kind ?? '', 'task_failed', text, space),
    );
  }
}
