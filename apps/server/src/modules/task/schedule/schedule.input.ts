import { BaseRequest, type RequestFields, type Unchecked } from '../../platform';
import type { ScheduleRow } from '../task.tables';
import { Schedule } from './schedule';
import { SchedulePolicy } from './schedule.policy';

// 스케줄 입력의 모양. 뜻(주기, 시간대, 요일 범위, 한도)은 Schedule이 검사한다.
// 설정을 한 번에 바꾸는 입력이라 만들기 · 고치기 모두 칸을 다 읽는다. 시각은 API에서 atTime("09:30"), 칸은 at_minute(570).
// 레시피 칸(어디로 · 받을 것 · 지킬 것 · 계기 · 앞 레시피)도 같다: 보내지 않으면 기본값으로 돌아간다.

const VERSION_MAX = 2_147_483_647;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** 만들기 · 고치기의 설정 칸. 매일이면 atTime과 weekdays(월 1 ~ 일 7), N시간마다면 everyHours, N분마다면 everyMinutes */
function settingsOf(
  f: RequestFields,
  body: Record<string, unknown>,
): Partial<Unchecked<ScheduleRow>> {
  return {
    title: f.text('title', Schedule.TITLE_MAX),
    agent_id: body.agentId === undefined || body.agentId === null ? null : f.uuid('agentId'),
    enabled: f.boolean('enabled'),
    mode: f.text('mode', 20),
    at_minute: minuteOf(f, body.atTime),
    weekdays: weekdaysOf(f, body.weekdays),
    every_hours: f.optionalInteger('everyHours', 1, 24),
    every_minutes: f.optionalInteger(
      'everyMinutes',
      SchedulePolicy.MINUTES_MIN,
      SchedulePolicy.MINUTES_MAX,
    ),
    // 한 번 실행의 날짜 · 시각 (ISO, 2026-11-27 캘린더). 다른 주기면 쓰지 않는다
    run_at: f.optionalDate('runAt'),
    time_zone: f.text('timeZone', 100),
    instruction: f.optionalText('instruction', Schedule.INSTRUCTION_MAX) ?? '',
    // 레시피 칸 (2차 5단계). 보내지 않으면 기본값 (어디로는 task)
    destination: f.optionalText('destination', 20) ?? undefined,
    deliver: f.optionalText('deliver', 20),
    // 회차의 답을 관리자 메일로도 (2026-11-27). 보내지 않으면 끔
    mail: body.mail === undefined || body.mail === null ? false : f.boolean('mail'),
    rules: f.optionalText('rules', Schedule.RULES_MAX) ?? '',
    trigger: f.optionalText('trigger', 20) ?? undefined,
    after_id: body.afterId === undefined || body.afterId === null ? null : f.uuid('afterId'),
    daily_max: f.integer('dailyMax', 1, Schedule.DAILY_MAX_LIMIT),
    // 프로젝트 · 작업에 건 자동화 (C, docs/작업장.md 17장). 작업만 보내면 그 작업의 프로젝트로 채운다
    project_id:
      body.projectId === undefined || body.projectId === null ? null : f.uuid('projectId'),
    room_id: body.roomId === undefined || body.roomId === null ? null : f.uuid('roomId'),
  };
}

/** "09:30" → 570. 없으면 null */
function minuteOf(f: RequestFields, value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const match = typeof value === 'string' ? TIME.exec(value) : null;
  if (!match) {
    f.reject('atTime', '00:00~23:59 모양이어야 해요');
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 요일 숫자 목록. 없으면 매일 */
function weekdaysOf(f: RequestFields, value: unknown): readonly number[] {
  if (value === undefined || value === null) return [1, 2, 3, 4, 5, 6, 7];
  if (!Array.isArray(value) || value.length > 7 || !value.every(Number.isInteger)) {
    f.reject('weekdays', '요일 숫자(월 1 ~ 일 7) 목록이어야 해요');
    return [];
  }
  return value as number[];
}

/** POST /api/schedules. 같은 requestId가 다시 오면 처음 만든 스케줄 */
export class CreateScheduleInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly settings: Partial<Unchecked<ScheduleRow>>,
  ) {
    super();
  }

  static from(raw: unknown): CreateScheduleInput {
    const body = { ...(raw as object) } as Record<string, unknown>;
    return BaseRequest.read(
      body,
      (f) => new CreateScheduleInput(f.text('requestId', 200), settingsOf(f, body)),
    );
  }
}

/** PATCH /api/schedules/:id. 본 version과 설정 전부 */
export class UpdateScheduleInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly settings: Partial<Unchecked<ScheduleRow>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateScheduleInput {
    const body = { ...(raw as object), id } as Record<string, unknown>;
    return BaseRequest.read(
      body,
      (f) =>
        new UpdateScheduleInput(
          f.uuid('id'),
          f.integer('version', 1, VERSION_MAX),
          settingsOf(f, body),
        ),
    );
  }
}

/** GET /api/schedules?agentId= */
export class ListSchedulesInput extends BaseRequest {
  private constructor(readonly agentId: string | null) {
    super();
  }

  static from(raw: unknown): ListSchedulesInput {
    const query = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      query,
      (f) =>
        new ListSchedulesInput(
          query.agentId === undefined || query.agentId === '' ? null : f.uuid('agentId'),
        ),
    );
  }
}

/** GET /api/schedules/calendar?from=&to= (2026-11-27): ISO 시각 둘, 62일까지 (한 달 보기에 앞뒤 주를 더한 만큼) */
export class ScheduleCalendarInput extends BaseRequest {
  static readonly DAYS_MAX = 62;

  private constructor(
    readonly from: Date,
    readonly to: Date,
  ) {
    super();
  }

  static from(raw: unknown): ScheduleCalendarInput {
    return BaseRequest.read(raw ?? {}, (f) => {
      const from = f.optionalDate('from');
      const to = f.optionalDate('to');
      if (from === null) f.reject('from', 'ISO 8601 날짜여야 해요');
      if (to === null) f.reject('to', 'ISO 8601 날짜여야 해요');
      const start = from ?? new Date(0);
      const end = to ?? new Date(0);
      const days = (end.getTime() - start.getTime()) / 86_400_000;
      if (from && to && (days <= 0 || days > ScheduleCalendarInput.DAYS_MAX))
        f.reject('to', `from 뒤 ${ScheduleCalendarInput.DAYS_MAX}일 안이어야 해요`);
      return new ScheduleCalendarInput(start, end);
    });
  }
}
