import { Injectable } from '@nestjs/common';
import { type Actor, BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ChatRivalService } from '../chat/chat-rival.service';
import type { PartRow } from './part-copy.policy';
import { PartCopyService } from './part-copy.service';
import { SubtaskService } from './subtask.service';
import { Task } from './task';
import { TaskStates } from './task-states.policy';

// 나눈 일 모으기 (O4a 2026-12-23, docs/허브.md 5s): 나눈 사본이 준비되거나 합쳐졌을 때(hub.workspace.changed),
// 세션의 회차가 끝나거나 기다릴 때(task.task.changed) 위 작업을 다시 본다.
// 후보(O4b)면 합치기를 적은 뒤에 회차를 끝낼지 본다
@Injectable()
export class PartCopyHandler extends BaseHandler {
  static readonly TOPICS = ['hub.workspace.changed', Task.CHANGED];

  constructor(
    private readonly parts: PartCopyService,
    private readonly subtasks: SubtaskService,
    private readonly rivals: ChatRivalService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const actor = new SystemActor();
    const taskId = event.text('taskId');
    if (taskId === null) return;
    if (event.name === Task.CHANGED) {
      const status = event.text('status') ?? '';
      const ended = TaskStates.isFinished(status);
      if (!ended && status !== Task.WAITING) return;
      for (const { rows, again } of await this.parts.released(taskId, ended))
        for (const row of rows) await this.settle(actor, row, again);
      if (ended) await this.rivals.settle(event.spaceId, taskId);
      return;
    }
    const files = Array.isArray(event.data.files) ? event.data.files.map(String) : [];
    const change = {
      workspaceId: event.text('workspaceId') ?? '',
      taskId,
      state: event.text('state') ?? '',
      merge: event.text('merge'),
      files,
      error: event.text('error'),
    };
    for (const row of await this.parts.follow(event.spaceId, change)) await this.settle(actor, row);
    await this.rivals.settle(event.spaceId, taskId);
  }

  /** 실패한 일로 위 작업을 두 번 깨우지 않게, 끝낸 일이 아니면 취소처럼 넘긴다 */
  private settle(actor: Actor, row: PartRow, again = false): Promise<void> {
    const status = row.status === Task.DONE ? Task.DONE : Task.CANCELLED;
    return this.subtasks.settle(actor, row.id, status, again);
  }
}
