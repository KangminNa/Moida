import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind, type NoticeNew, WallClock } from '../../platform';
import type { EventOccurrence } from '../event/calendar-event.query';
import type { CalendarEventView } from '../event/calendar-event.view';

// calendar가 알리는 것 (캘린더 C1). 어디로 · 언제 보낼지는 platform이 정한다 (알림 설정의 경로 · 조용한 시간).
// 이벤트 없이 CalendarNoticeService가 같은 트랜잭션에서 Notices.post로 남기고, 종류는 설정 화면에 보이게 등록한다
@Injectable()
export class CalendarNotices implements OnModuleInit {
  static readonly REMINDER = 'calendar.reminder';
  static readonly TODAY = 'calendar.today';
  static readonly MODA_PUT = 'calendar.moda_put';
  private static readonly LINK = '/admin/calendar';

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(CalendarNotices.REMINDER, '일정 미리 알림', NoticeKind.IMMEDIATE),
    );
    this.catalog.define(new NoticeKind(CalendarNotices.TODAY, '아침 일정', NoticeKind.IMMEDIATE));
    this.catalog.define(
      new NoticeKind(CalendarNotices.MODA_PUT, 'Moda가 넣은 일정', NoticeKind.LOG),
    );
  }

  /** 일정 하나의 미리 알림: "10분 뒤 · 14:00" */
  static reminder(due: EventOccurrence, minutes: number): NoticeNew {
    const w = WallClock.read(due.at, due.row.time_zone);
    const clock = `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
    const when =
      minutes === 0
        ? '지금 시작'
        : minutes % 1440 === 0
          ? `${minutes / 1440}일 뒤`
          : minutes % 60 === 0
            ? `${minutes / 60}시간 뒤`
            : `${minutes}분 뒤`;
    return {
      space_id: due.row.space_id,
      kind: CalendarNotices.REMINDER,
      severity: NoticeKind.IMMEDIATE,
      title: due.row.title,
      body: due.row.all_day ? `${when} · 하루 종일` : `${when} · ${clock}`,
      link: CalendarNotices.LINK,
      group_key: `calendar-reminder:${due.row.id}:${due.at.getTime()}`,
      data: { eventId: due.row.id, occursAt: due.at.toISOString(), minutes },
    };
  }

  /** 아침 알림: 그날 하나로 묶는다 */
  static today(spaceId: string, day: string, text: string): NoticeNew {
    return {
      space_id: spaceId,
      kind: CalendarNotices.TODAY,
      severity: NoticeKind.IMMEDIATE,
      title: `오늘 일정 (${day})`,
      body: text,
      link: CalendarNotices.LINK,
      group_key: `calendar-today:${day}`,
      data: { day },
    };
  }

  /** Moda가 일정을 만들었다는 기록 한 줄 (MCP calendar_put, C3). 기록 등급이라 알림 센터에만 */
  static madeByModa(spaceId: string, view: CalendarEventView): NoticeNew {
    const e = view.toJSON();
    const w = WallClock.read(new Date(e.startsAt), e.timeZone);
    const day = `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
    const clock = `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
    return {
      space_id: spaceId,
      kind: CalendarNotices.MODA_PUT,
      severity: NoticeKind.LOG,
      title: `Moda가 일정을 넣었어요: ${e.title}`,
      body: e.allDay ? `${day} · 하루 종일` : `${day} ${clock}`,
      link: `${CalendarNotices.LINK}?event=${e.id}`,
      group_key: `calendar-moda-put:${e.id}`,
      data: { eventId: e.id },
    };
  }
}
