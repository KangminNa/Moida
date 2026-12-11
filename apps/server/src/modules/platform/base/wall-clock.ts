import { RuleViolation } from './errors';

/** 그 순간을 한 시간대의 벽시계로 읽은 값 (요일은 ISO: 월 1 ~ 일 7) */
export interface WallTime {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
}

// 시간대의 벽시계 계산 한 곳 (2026-12-11, 캘린더 C1에서 task의 스케줄 규칙에서 올렸다).
// 시간대는 IANA 이름이고, 오프셋은 JavaScript에 들어 있는 Intl로 그때그때 구한다 (서머타임 포함). 크론 · RRULE 라이브러리를 넣지 않는다.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 시각 계산. 스케줄 · 캘린더가 함께 쓴다
export class WallClock {
  private static readonly MINUTE_MS = 60_000;
  private static readonly WEEKDAYS: Readonly<Record<string, number>> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };

  /** 알 수 없는 시간대면 RuleViolation */
  static assertTimeZone(timeZone: string): void {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone });
    } catch {
      throw new RuleViolation(`알 수 없는 시간대예요: ${timeZone}`);
    }
  }

  /** 그 시간대에서 그날의 하루 중 분(atMinute)이 되는 순간. 서머타임으로 없는 시각이면 앞으로 민다. 날이 넘치면(32일) 다음 달로 */
  static instant(
    year: number,
    month: number,
    day: number,
    atMinute: number,
    timeZone: string,
  ): Date {
    const wall = Date.UTC(year, month - 1, day, Math.floor(atMinute / 60), atMinute % 60);
    let guess = wall - WallClock.offset(new Date(wall), timeZone);
    guess = wall - WallClock.offset(new Date(guess), timeZone);
    return new Date(guess);
  }

  /** 그 순간이 시간대에서 어느 날인가 ("2026-11-06") */
  static dayOf(at: Date, timeZone: string): string {
    const l = WallClock.read(at, timeZone);
    return `${l.year}-${String(l.month).padStart(2, '0')}-${String(l.day).padStart(2, '0')}`;
  }

  /** 그 순간을 시간대의 벽시계로 읽는다 */
  static read(at: Date, timeZone: string): WallTime {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    }).formatToParts(at);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return {
      year: Number(part('year')),
      month: Number(part('month')),
      day: Number(part('day')),
      hour: Number(part('hour')),
      minute: Number(part('minute')),
      weekday: WallClock.WEEKDAYS[part('weekday')] ?? 0,
    };
  }

  /** 그 순간의 시간대 오프셋 (밀리초, UTC보다 빠르면 양수) */
  private static offset(at: Date, timeZone: string): number {
    const l = WallClock.read(at, timeZone);
    const wall = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute);
    return wall - Math.floor(at.getTime() / WallClock.MINUTE_MS) * WallClock.MINUTE_MS;
  }
}
