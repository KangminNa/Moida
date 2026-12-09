import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { SkillPilotService } from './skill-pilot.service';

// 스킬 바뀜 (Moda 2 S4c): 일이 끝날 때마다(task.task.changed done) 그 일의 스킬 제안을 시범으로 보내고, 시범 중인 스킬을 판정한다
@Injectable()
export class SkillPilotHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['task.task.changed'];

  constructor(private readonly pilots: SkillPilotService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const taskId = event.text('taskId');
    if (event.text('status') !== 'done' || taskId === null) return;
    const actor = new SystemActor();
    await this.pilots.start(actor, event.spaceId, taskId);
    await this.pilots.judge(actor, event.spaceId);
  }
}
