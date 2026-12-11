import { type CalendarFeed, WallClock } from '../../platform';
import type { EventOccurrence } from '../event/calendar-event.query';

// 아침 알림의 본문 (캘린더 C1): 오늘 일정(시작 순서) · 오늘 도는 자동화 · 끝까지 모드의 시간 끝 · 지금 상태 한 줄들.
// 줄마다 "HH:MM 제목"이고 하루 종일은 "하루 종일 제목". 알릴 것이 없으면 null
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 글 만들기 한 곳
export class TodayBrief {
  /** 줄 수의 상한 (알림 본문이 길어지지 않게, 넘으면 "외 N개") */
  static readonly LINES_MAX = 12;

  static of(
    events: readonly EventOccurrence[],
    feeds: readonly CalendarFeed[],
    brief: readonly string[],
    timeZone: string,
  ): string | null {
    const clock = (at: Date) => {
      const w = WallClock.read(at, timeZone);
      return `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
    };
    const timed = [
      ...events.map((e) => ({
        at: e.at,
        line: e.row.all_day ? `하루 종일 ${e.row.title}` : `${clock(e.at)} ${e.row.title}`,
        first: e.row.all_day,
      })),
      ...feeds.map((f) => ({
        at: f.at,
        line: `${clock(f.at)} ${f.source === 'schedule' ? '자동화 ' : ''}${f.title}`,
        first: false,
      })),
    ].sort((a, b) => Number(b.first) - Number(a.first) || a.at.getTime() - b.at.getTime());
    const lines = timed.map((t) => t.line);
    const shown = lines.slice(0, TodayBrief.LINES_MAX);
    if (lines.length > shown.length) shown.push(`외 ${lines.length - shown.length}개`);
    const all = [...shown, ...brief];
    return all.length ? all.join('\n') : null;
  }
}
