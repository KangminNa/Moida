import {
  BaseEntity,
  type ColumnRules,
  Conflict,
  DomainEvent,
  Forbidden,
  RuleViolation,
  TableEntity,
  type Unchecked,
  WallClock,
} from '../../platform';
import type { EventMadeBy, EventNew, EventRevisionNew, EventRow } from '../calendar.tables';
import { CalendarEventView } from './calendar-event.view';
import { EventRepeat } from './event-repeat.policy';

/** 누가 바꾸는가: 관리자 · Moda(그 일) */
export interface EventEditor {
  by: EventMadeBy;
  taskId: string | null;
}

// 일정 하나 (calendar.events, 캘린더 C1 2026-12-11). 만들기 · 고치기 · 지우기마다 판(revision)을 올리고 판 표에 한 줄 (원칙 2).
// Moda는 자기가 만든 일정만 고친다 (원칙 3). 지우기는 관리자 (휴지통, deleted_at)
export class CalendarEvent extends TableEntity<EventRow, EventNew> {
  static readonly CHANGED = 'calendar.event.changed';
  static readonly TITLE_MAX = 200;
  static readonly NOTE_MAX = 2000;
  static readonly REMIND_COUNT = 3;
  static readonly REMIND_MAX = 10080;
  static readonly OWNER: EventEditor = { by: 'owner', taskId: null };

  /** Moda(또는 역할 에이전트)가 그 일에서 바꾼다 (MCP calendar_put, C3) */
  static moda(taskId: string): EventEditor {
    return { by: 'moda', taskId };
  }

  private static readonly RULES: ColumnRules<EventRow> = {
    title: (value) => {
      const title = value.replace(/\s+/g, ' ').trim();
      if (title.length < 1 || title.length > CalendarEvent.TITLE_MAX)
        throw new RuleViolation(`제목은 1~${CalendarEvent.TITLE_MAX}자예요`);
      return title;
    },
    note: (value) => {
      const note = value.trim();
      if (note.length > CalendarEvent.NOTE_MAX)
        throw new RuleViolation(`메모는 ${CalendarEvent.NOTE_MAX}자까지예요`);
      return note;
    },
    starts_at: (value) => value,
    ends_at: (value) => value,
    all_day: (value) => value,
    time_zone: (value) => {
      WallClock.assertTimeZone(value);
      return value;
    },
    repeat: (value) => value,
    remind_minutes: (value) => CalendarEvent.remindOf(value),
    project_id: (value) => value,
  };

  /** 새 일정 (판 1). 미리 알림을 보내지 않았으면 설정의 기본값 */
  static open(
    spaceId: string,
    requestId: string,
    fields: Partial<Unchecked<EventRow>>,
    editor: EventEditor,
    defaultRemind: readonly number[],
    now: Date,
  ): CalendarEvent {
    const event = new CalendarEvent(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        request_id: requestId,
        title: '',
        note: '',
        starts_at: now,
        ends_at: now,
        all_day: false,
        time_zone: 'UTC',
        repeat: EventRepeat.NONE,
        remind_minutes: [...defaultRemind],
        project_id: null,
        made_by: editor.by,
        made_by_task: editor.taskId,
        revision: 1,
        version: 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    event.accept(fields, CalendarEvent.RULES);
    event.settle();
    event.record(event.changed());
    return event;
  }

  static restore(row: EventRow): CalendarEvent {
    return new CalendarEvent(row);
  }

  /** 같은 requestId로 다시 보낸 만들기인가: 제목이나 시작이 다르면 409 */
  assertResent(fields: Partial<Unchecked<EventRow>>): void {
    const sameTitle = fields.title === undefined || fields.title.trim() === this.row.title;
    const sameStart =
      fields.starts_at === undefined || fields.starts_at.getTime() === this.row.starts_at.getTime();
    if (!sameTitle || !sameStart)
      throw new Conflict('같은 requestId로 다른 일정을 만들었어요').because('request_reused');
  }

  /** 고친다. Moda는 관리자가 만든 일정을 고치지 못한다. 바뀐 것이 없으면 판을 올리지 않는다 */
  edit(changes: Partial<Unchecked<EventRow>>, editor: EventEditor, now: Date): void {
    if (this.row.deleted_at !== null) throw new RuleViolation('지운 일정이에요');
    if (editor.by === 'moda' && this.row.made_by === 'owner')
      throw new Forbidden('owner', '관리자가 만든 일정이에요: 대화로 물어봐요').because(
        'owner_event',
      );
    const before = this.row;
    this.accept(changes, CalendarEvent.RULES);
    this.settle();
    if (this.row === before) return;
    this.bump(now);
  }

  /** 관리자가 지운다 (휴지통, 판은 남는다) */
  remove(now: Date): void {
    if (this.row.deleted_at !== null) throw new RuleViolation('이미 지운 일정이에요');
    this.put('deleted_at', now);
    this.bump(now);
  }

  /** 지금 판을 판 표의 줄로 (추가만: 트리거가 UPDATE · DELETE를 막는다) */
  revisionRow(editor: EventEditor, now: Date): EventRevisionNew {
    const r = this.row;
    return {
      id: BaseEntity.newId(),
      event_id: r.id,
      revision: r.revision,
      title: r.title,
      note: r.note,
      starts_at: r.starts_at,
      ends_at: r.ends_at,
      all_day: r.all_day,
      time_zone: r.time_zone,
      repeat: r.repeat,
      remind_minutes: r.remind_minutes,
      project_id: r.project_id,
      deleted: r.deleted_at !== null,
      changed_by: editor.by,
      changed_by_task: editor.taskId,
      created_at: now,
    };
  }

  /** 첫 차례로 본 일정 */
  view(): CalendarEventView {
    return new CalendarEventView(this.row, this.row.starts_at);
  }

  /** 시작 · 끝 · 하루 종일 · 반복을 함께 맞춰 본다 (칸 하나씩은 RULES가 본다) */
  private settle(): void {
    const r = this.row;
    if (r.ends_at < r.starts_at) throw new RuleViolation('끝이 시작보다 앞이에요');
    if (r.all_day) {
      const midnight = (at: Date) => {
        const w = WallClock.read(at, r.time_zone);
        return w.hour === 0 && w.minute === 0 && at.getUTCSeconds() === 0;
      };
      if (!midnight(r.starts_at) || !midnight(r.ends_at) || r.ends_at <= r.starts_at)
        throw new RuleViolation('하루 종일 일정은 그날 0시부터 끝나는 다음 날 0시까지예요');
    }
    const repeat = EventRepeat.of(r.repeat, r.starts_at, r.time_zone);
    // jsonb는 키 순서를 바꿔 돌려주므로 키를 정렬해 견준다
    const key = (v: unknown) => JSON.stringify(v, Object.keys(v ?? {}).sort());
    if (key(repeat) !== key(r.repeat)) this.put('repeat', repeat);
  }

  private bump(now: Date): void {
    this.put('revision', this.row.revision + 1);
    this.put('updated_at', now);
    this.record(this.changed());
  }

  private changed(): DomainEvent {
    return new DomainEvent(CalendarEvent.CHANGED, 1, this.row.space_id, { eventId: this.row.id });
  }

  private static remindOf(value: readonly number[]): number[] {
    const minutes = [...new Set(value)].sort((a, b) => a - b);
    if (minutes.length > CalendarEvent.REMIND_COUNT)
      throw new RuleViolation(`미리 알림은 ${CalendarEvent.REMIND_COUNT}개까지예요`);
    if (minutes.some((m) => !Number.isInteger(m) || m < 0 || m > CalendarEvent.REMIND_MAX))
      throw new RuleViolation(`미리 알림은 0~${CalendarEvent.REMIND_MAX}분 전이에요`);
    return minutes;
  }
}
