import type { EventRow } from '../calendar.tables';

// 캘린더 C1 (2026-12-11). 반복 일정은 차례마다 한 줄이고 startsAt · endsAt은 그 차례의 것, occurrenceAt은 그 차례의 시작이다

/** 일정의 한 차례 */
export class CalendarEventView {
  constructor(
    private readonly r: EventRow,
    private readonly occurrenceAt: Date,
  ) {}

  toJSON() {
    const r = this.r;
    const length = r.ends_at.getTime() - r.starts_at.getTime();
    return {
      id: r.id,
      occurrenceAt: this.occurrenceAt.toISOString(),
      title: r.title,
      note: r.note,
      startsAt: this.occurrenceAt.toISOString(),
      endsAt: new Date(this.occurrenceAt.getTime() + length).toISOString(),
      allDay: r.all_day,
      timeZone: r.time_zone,
      /** 반복의 첫 차례 시작 (고치면 반복 전체가 바뀐다) */
      seriesStartsAt: r.starts_at.toISOString(),
      repeat: r.repeat,
      remindMinutes: r.remind_minutes,
      projectId: r.project_id,
      madeBy: r.made_by,
      revision: r.revision,
      version: r.version,
    };
  }
}

/** 다른 모듈의 시각 하나 (자동화의 다음 실행 · 끝까지 모드의 시간 끝). 읽기만 */
export class CalendarFeedView {
  constructor(
    private readonly source: string,
    private readonly title: string,
    private readonly at: Date,
    private readonly link: string | null,
  ) {}

  toJSON() {
    return { source: this.source, title: this.title, at: this.at.toISOString(), link: this.link };
  }
}

/** GET api/calendar: 기간 안의 일정 차례들(시작 순서)과 다른 모듈의 시각들 */
export class CalendarRangeView {
  constructor(
    private readonly events: readonly CalendarEventView[],
    private readonly feeds: readonly CalendarFeedView[],
  ) {}

  toJSON() {
    return {
      events: this.events.map((e) => e.toJSON()),
      feeds: this.feeds.map((f) => f.toJSON()),
    };
  }
}
