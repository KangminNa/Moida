import { BaseRequest, type RequestFields } from '../../platform';
import { ScheduleRun } from './schedule-run';

function outcomeOf<T extends string>(f: RequestFields, allowed: readonly T[]): T {
  const said = f.text('outcome', 20);
  const outcome = allowed.find((o) => o === said);
  if (!outcome) f.reject('outcome', `${allowed.join(' · ')} 중 하나예요`);
  return outcome ?? (allowed[0] as T);
}

/** MCP run_result { outcome, note }: 스케줄이 맡긴 회차를 끝내며 */
export class RunResultInput extends BaseRequest {
  private constructor(
    readonly outcome: (typeof ScheduleRun.TOLD)[number],
    readonly note: string,
  ) {
    super();
  }

  static from(raw: unknown): RunResultInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new RunResultInput(outcomeOf(f, ScheduleRun.TOLD), f.text('note', ScheduleRun.NOTE_MAX)),
    );
  }
}

/** MCP run_held { task_id, outcome, note?, locked? }: Moida 앱이 보내기 직전에 멈췄거나 사람이 눌렀을 때. locked면 화면이 잠겨 있어 못 했다 */
export class RunHeldInput extends BaseRequest {
  private constructor(
    readonly taskId: string,
    readonly outcome: (typeof ScheduleRun.PRESSED)[number],
    readonly note: string,
    readonly locked: boolean,
  ) {
    super();
  }

  static from(raw: unknown): RunHeldInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new RunHeldInput(
          f.uuid('task_id'),
          outcomeOf(f, ScheduleRun.PRESSED),
          f.optionalText('note', ScheduleRun.NOTE_MAX) ?? '',
          f.optionalBoolean('locked'),
        ),
    );
  }
}

/** GET /api/schedules/:id/runs */
export class ScheduleRunsInput extends BaseRequest {
  private constructor(readonly scheduleId: string) {
    super();
  }

  static from(id: string): ScheduleRunsInput {
    return BaseRequest.read({ id }, (f) => new ScheduleRunsInput(f.uuid('id')));
  }
}
