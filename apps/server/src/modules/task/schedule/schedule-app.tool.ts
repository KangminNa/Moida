import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ActScheduleInput } from './schedule.input';
import { ScheduleQuery } from './schedule.query';
import { ScheduleService } from './schedule.service';
import type { SchedulesOfAppView } from './schedule-app.view';

// Moida 앱의 자동화 화면만 쓴다 (2026-12-31, docs/허브.md 8r장): 권한 hub는 앱의 로그인에만 있어 Moda에는 보이지 않는다

/** schedules_here: 그 컴퓨터에서 하는 스케줄과 지난 실행. 목록이 보이는 동안 되풀이해 읽는다 */
@Injectable()
export class SchedulesHereTool extends BaseTool {
  readonly name = 'schedules_here';
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  override readonly polled = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly schedules: ScheduleQuery) {
    super();
  }

  handle(actor: Actor): Promise<SchedulesOfAppView> {
    return this.schedules.ofApp(actor);
  }
}

/** schedule_act: 지금 한 번 · 켜기 · 끄기를 눌렀다. 답은 새 목록 */
@Injectable()
export class ScheduleActTool extends BaseTool {
  readonly name = 'schedule_act';
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      schedule_id: { type: 'string', format: 'uuid' },
      version: { type: 'integer', minimum: 1 },
      action: { type: 'string', enum: [...ActScheduleInput.ACTIONS] },
    },
    required: ['schedule_id', 'version', 'action'],
  };

  constructor(
    private readonly service: ScheduleService,
    private readonly schedules: ScheduleQuery,
  ) {
    super();
  }

  async handle(actor: Actor, raw: unknown): Promise<SchedulesOfAppView> {
    await this.service.press(actor, ActScheduleInput.from(raw));
    return this.schedules.ofApp(actor);
  }
}
