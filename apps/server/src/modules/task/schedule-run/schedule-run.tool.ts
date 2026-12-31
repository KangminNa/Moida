import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ScheduleRun } from './schedule-run';
import { RunHeldInput, RunResultInput } from './schedule-run.input';
import { ScheduleRunService } from './schedule-run.service';
import type { RunNotedView } from './schedule-run.view';

/** run_result: 스케줄이 맡긴 회차를 끝내며 결과를 한 줄로 남긴다. 글은 task.tools.ko.json에 */
@Injectable()
export class RunResultTool extends BaseTool {
  readonly name = 'run_result';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      outcome: { type: 'string', enum: [...ScheduleRun.TOLD] },
      note: { type: 'string', maxLength: ScheduleRun.NOTE_MAX },
    },
    required: ['outcome', 'note'],
  };

  constructor(private readonly runs: ScheduleRunService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<RunNotedView> {
    return this.runs.result(actor, RunResultInput.from(raw));
  }
}

/** run_held: Moida 앱만 쓴다 (권한 hub는 앱의 로그인에만 있다). 보내기 직전에 멈췄거나 사람이 보내기 · 넘기기를 눌렀다 */
@Injectable()
export class RunHeldTool extends BaseTool {
  readonly name = 'run_held';
  readonly scope = Actor.HUB;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      task_id: { type: 'string', format: 'uuid' },
      outcome: { type: 'string', enum: [...ScheduleRun.PRESSED] },
      note: { type: 'string', maxLength: ScheduleRun.NOTE_MAX },
      locked: { type: 'boolean' },
    },
    required: ['task_id', 'outcome'],
  };

  constructor(private readonly runs: ScheduleRunService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<RunNotedView> {
    return this.runs.held(actor, RunHeldInput.from(raw));
  }
}
