import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { CommandService } from './command.service';

// 허브의 스크립트가 끝나면 명령 책의 피드백을 남긴다 (T8b 2026-12-18, docs/허브.md 5e장).
// 명령으로 돈 것은 세고, 명령 없이 해낸 것은 큐에 넣는다. 두 번 불려도 하나 (스크립트마다 한 줄)
@Injectable()
export class CommandEndHandler extends BaseHandler {
  static readonly TOPIC = 'hub.script.ended';

  constructor(private readonly commands: CommandService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { revision } = event.data;
    const scriptId = event.text('scriptId');
    const hubId = event.text('hubId');
    const status = event.text('status');
    if (scriptId === null || hubId === null || status === null) return;
    await this.commands.noteEnd(event.spaceId, {
      scriptId,
      hubId,
      status,
      taskId: event.text('taskId'),
      command: event.text('command'),
      revision: typeof revision === 'number' ? revision : null,
    });
  }
}
