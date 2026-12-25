import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { ScriptService } from './script.service';

// 일이 끝났거나 멈췄다 (2026-12-24, docs/허브.md 4장): 그 일이 컴퓨터에 맡긴 스크립트도 멈춘다. 대화의 멈춤 · 바꾸기 · 끝은
// 일의 상태로 오고, 기다리던 일은 상태가 그대로라 대화의 멈춤(task.chat.paused)으로 온다. 이벤트의 차례가 바뀔 수 있어 지금 상태는 서비스가 다시 본다
@Injectable()
export class ScriptTaskHandler extends BaseHandler {
  /** task의 이벤트. hub는 task를 모르고 이름만 맞춘다 */
  static readonly TOPICS: readonly string[] = ['task.task.changed', 'task.chat.paused'];
  private static readonly GOING: readonly string[] = ['queued', 'running'];

  constructor(private readonly scripts: ScriptService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const taskId = event.text('taskId');
    if (taskId === null || ScriptTaskHandler.GOING.includes(event.text('status') ?? '')) return;
    await this.scripts.closeOf(event.spaceId, taskId);
  }
}
