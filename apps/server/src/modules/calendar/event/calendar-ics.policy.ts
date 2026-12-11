import { WallClock } from '../../platform';
import type { EventRow } from '../calendar.tables';

/** ics에 실을 차례 하나 */
export interface IcsOccurrence {
  row: EventRow;
  at: Date;
}

// 폰 캘린더가 구독하는 ics 글 (캘린더 C4, 2026-12-11, RFC 5545). 반복은 RRULE 대신 차례마다 VEVENT 하나로 펼친다:
// 서버의 반복 규칙(EventRepeat)과 결과가 늘 같고 VTIMEZONE을 만들지 않아도 된다. 시각은 UTC, 하루 종일은 그 시간대의 날짜.
// 제목과 시간만 싣는다 (메모 · 프로젝트는 바깥 앱으로 복사되지 않게, 원칙 5)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 글 만들기. 쿼리가 차례를 모아 넘긴다
export class CalendarIcs {
  private static readonly CRLF = '\r\n';
  /** 줄 하나의 최대 바이트 (줄 끝 제외, RFC 5545 3.1) */
  private static readonly LINE_OCTETS = 75;

  static render(occurrences: readonly IcsOccurrence[], now: Date): string {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Moida//Calendar//KO',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Moida',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'X-PUBLISHED-TTL:PT1H',
    ];
    for (const o of occurrences) lines.push(...CalendarIcs.event(o, now));
    lines.push('END:VCALENDAR');
    return lines.map(CalendarIcs.fold).join(CalendarIcs.CRLF) + CalendarIcs.CRLF;
  }

  private static event({ row, at }: IcsOccurrence, now: Date): string[] {
    const end = new Date(at.getTime() + (row.ends_at.getTime() - row.starts_at.getTime()));
    const when = row.all_day
      ? [
          `DTSTART;VALUE=DATE:${CalendarIcs.date(at, row.time_zone)}`,
          `DTEND;VALUE=DATE:${CalendarIcs.date(end, row.time_zone)}`,
        ]
      : [`DTSTART:${CalendarIcs.utc(at)}`, `DTEND:${CalendarIcs.utc(end)}`];
    return [
      'BEGIN:VEVENT',
      // 차례마다 다른 id: 반복을 고치면 폰 캘린더가 차례를 새로 받는다
      `UID:${row.id}-${at.getTime()}@moida`,
      `DTSTAMP:${CalendarIcs.utc(now)}`,
      `LAST-MODIFIED:${CalendarIcs.utc(row.updated_at)}`,
      ...when,
      `SUMMARY:${CalendarIcs.text(row.title)}`,
      'END:VEVENT',
    ];
  }

  /** 20261211T013000Z */
  private static utc(at: Date): string {
    return `${at.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  }

  /** 시간대의 날짜 20261211 */
  private static date(at: Date, timeZone: string): string {
    return WallClock.dayOf(at, timeZone).replace(/-/g, '');
  }

  /** TEXT 값: 역슬래시 · 세미콜론 · 쉼표 · 줄바꿈을 막는다 */
  private static text(value: string): string {
    return value
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  /** 75바이트마다 접는다 (이어지는 줄은 빈칸 하나로 시작). 한글이 바이트 중간에서 잘리지 않게 글자 단위로 센다 */
  private static fold(line: string): string {
    if (Buffer.byteLength(line) <= CalendarIcs.LINE_OCTETS) return line;
    const parts: string[] = [];
    let current = '';
    let size = 0;
    for (const char of line) {
      const bytes = Buffer.byteLength(char);
      const limit = parts.length === 0 ? CalendarIcs.LINE_OCTETS : CalendarIcs.LINE_OCTETS - 1;
      if (size + bytes > limit) {
        parts.push(current);
        current = '';
        size = 0;
      }
      current += char;
      size += bytes;
    }
    parts.push(current);
    return parts.join(`${CalendarIcs.CRLF} `);
  }
}
