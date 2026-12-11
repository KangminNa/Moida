import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { EventRow } from '../calendar.tables';
import { CalendarEvent } from './calendar-event';

// 일정 입력의 모양. 뜻(시간대 · 시작과 끝 · 하루 종일 · 반복 · 미리 알림)은 CalendarEvent의 RULES와 EventRepeat이 검사한다.

/** 관리자가 정하는 칸. 칸 하나에 한 줄이다. 보내지 않은 칸은 그대로 */
const COLUMNS: ColumnReaders<EventRow> = {
  title: (f, n) => f.text(n, CalendarEvent.TITLE_MAX),
  note: (f, n) => f.optionalText(n, CalendarEvent.NOTE_MAX) ?? '',
  starts_at: (f, n) => f.optionalDate(n) ?? undefined,
  ends_at: (f, n) => f.optionalDate(n) ?? undefined,
  all_day: (f, n) => f.boolean(n),
  time_zone: (f, n) => f.text(n, 64),
  /** { every, weekdays?, until? } (모양은 EventRepeat이 본다) */
  repeat: (f, n) => f.optionalRecord(n),
  remind_minutes: (f, n) =>
    f.optionalIntegerList(n, CalendarEvent.REMIND_COUNT, 0, CalendarEvent.REMIND_MAX) ?? [],
  /** null · ""은 프로젝트 떼기 */
  project_id: (f, n) => (f.optionalText(n, 36) === null ? null : f.uuid(n)),
};

/** POST /api/calendar/events { requestId, title, startsAt, endsAt, allDay, timeZone, repeat?, remindMinutes?, projectId?, note? }. 같은 requestId는 처음 만든 것 */
export class CreateEventInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fields: Partial<Unchecked<EventRow>>,
  ) {
    super();
  }

  static from(raw: unknown): CreateEventInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateEventInput(
          f.requestId(),
          f.columns(COLUMNS, ['title', 'starts_at', 'ends_at', 'all_day', 'time_zone']),
        ),
    );
  }
}

/** PATCH /api/calendar/events/:id { version, 칸… }. 본 version을 함께 보낸다 (낙관적 잠금) */
export class UpdateEventInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<EventRow>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateEventInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new UpdateEventInput(f.uuid('id'), f.version(), f.columns(COLUMNS)),
    );
  }
}

/** DELETE /api/calendar/events/:id { version } */
export class RemoveEventInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): RemoveEventInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new RemoveEventInput(f.uuid('id'), f.version()),
    );
  }
}

/**
 * MCP calendar_put { request_id, event_id?, base_version?, title?, starts_at?, ends_at?, all_day?, time_zone?, note?, repeat?, remind_minutes?, project_id? } (C3).
 * event_id가 없으면 만들기 (title · starts_at · ends_at · time_zone 필수, all_day는 없으면 false), 있으면 고치기 (base_version 필수, 보낸 칸만)
 */
export class PutEventInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    /** 고칠 일정과 본 version. null이면 만들기 */
    readonly target: { id: string; version: number } | null,
    readonly fields: Partial<Unchecked<EventRow>>,
  ) {
    super();
  }

  static fromTool(raw: unknown): PutEventInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    const body: Record<string, unknown> = {
      requestId: r.request_id,
      eventId: r.event_id,
      version: r.base_version,
      title: r.title,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      allDay: r.all_day ?? (r.event_id ? undefined : false),
      timeZone: r.time_zone,
      note: r.note,
      repeat: r.repeat,
      remindMinutes: r.remind_minutes,
      projectId: r.project_id,
    };
    // 보내지 않은 칸은 그대로 (고치기)
    for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
    return BaseRequest.read(body, (f) => {
      const requestId = f.requestId();
      if (body.eventId === undefined)
        return new PutEventInput(
          requestId,
          null,
          f.columns(COLUMNS, ['title', 'starts_at', 'ends_at', 'all_day', 'time_zone']),
        );
      const target = { id: f.uuid('eventId'), version: f.version() };
      return new PutEventInput(requestId, target, f.columns(COLUMNS));
    });
  }
}

/** GET /api/calendar?from=&to= (ISO 시각, 62일까지) */
export class CalendarRangeInput extends BaseRequest {
  static readonly DAYS_MAX = 62;

  private constructor(
    readonly from: Date,
    readonly to: Date,
  ) {
    super();
  }

  static from(raw: unknown): CalendarRangeInput {
    return BaseRequest.read(raw, (f) => {
      const from = f.optionalDate('from');
      const to = f.optionalDate('to');
      if (from === null) f.reject('from', '필수 값이에요');
      if (to === null) f.reject('to', '필수 값이에요');
      return new CalendarRangeInput(from ?? new Date(0), to ?? new Date(0));
    });
  }
}
