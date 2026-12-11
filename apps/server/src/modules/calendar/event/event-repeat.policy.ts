import { RuleViolation, WallClock } from '../../platform';

/** 일정의 반복 (calendar.events.repeat). weekdays는 매주일 때만(ISO 월 1 ~ 일 7), until은 마지막 날("YYYY-MM-DD", 그날 포함) */
export interface EventRepeatRule {
  every: 'none' | 'daily' | 'weekly' | 'monthly';
  weekdays?: number[];
  until?: string | null;
}

/** 반복을 펼칠 일정의 칸 */
export interface RepeatSource {
  starts_at: Date;
  time_zone: string;
  repeat: unknown;
}

// 일정의 반복 규칙 한 곳 (캘린더 C1, 2026-12-11). RRULE 대신 네 가지만: 없음 · 매일 · 매주(요일) · 매달(시작한 날짜).
// 차례의 시작은 시작 시각의 벽시계를 그날에 옮긴 것이라 서머타임이 바뀌어도 같은 시각이다 (WallClock).
// 매달은 그 날짜가 없는 달(31일 · 2월 29일)을 건너뛴다.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 반복 규칙. 일정 저장 · 기간 읽기 · 미리 알림이 함께 쓴다
export class EventRepeat {
  static readonly NONE: EventRepeatRule = { every: 'none' };
  private static readonly EVERY = ['none', 'daily', 'weekly', 'monthly'] as const;
  private static readonly DAY = /^\d{4}-\d{2}-\d{2}$/;
  private static readonly DAY_MS = 86_400_000;
  /** 한 번 펼칠 때 볼 날 수의 상한 (기간 62일 + 일정 길이 넉넉히) */
  private static readonly DAYS_MAX = 800;

  /** 들어온 반복을 검사해 저장할 모양으로. 매주에 요일이 없으면 시작한 요일 */
  static of(value: unknown, startsAt: Date, timeZone: string): EventRepeatRule {
    const raw = (value ?? {}) as Record<string, unknown>;
    const every = raw.every ?? 'none';
    if (!EventRepeat.EVERY.includes(every as never))
      throw new RuleViolation(`반복은 ${EventRepeat.EVERY.join(' · ')} 중 하나예요`);
    if (every === 'none') return EventRepeat.NONE;
    const until = raw.until ?? null;
    if (until !== null && (typeof until !== 'string' || !EventRepeat.DAY.test(until)))
      throw new RuleViolation('반복의 마지막 날은 YYYY-MM-DD예요');
    if (until !== null && until < WallClock.dayOf(startsAt, timeZone))
      throw new RuleViolation('반복의 마지막 날이 시작보다 앞이에요');
    const rule: EventRepeatRule = { every: every as EventRepeatRule['every'], until };
    if (every !== 'weekly') return rule;
    const given = Array.isArray(raw.weekdays) ? raw.weekdays : [];
    if (given.some((d) => !Number.isInteger(d) || d < 1 || d > 7))
      throw new RuleViolation('요일은 1(월) ~ 7(일)이에요');
    const weekdays = [...new Set(given as number[])].sort((a, b) => a - b);
    return {
      ...rule,
      weekdays: weekdays.length ? weekdays : [WallClock.read(startsAt, timeZone).weekday],
    };
  }

  /** 반복하는가 */
  static repeats(event: RepeatSource): boolean {
    return (event.repeat as EventRepeatRule | null)?.every !== 'none';
  }

  /** from 이상 to 미만에 시작하는 차례들의 시작 시각 (오름차순, max개까지) */
  static starts(event: RepeatSource, from: Date, to: Date, max: number): Date[] {
    const rule = EventRepeat.of(event.repeat, event.starts_at, event.time_zone);
    const start = event.starts_at;
    if (rule.every === 'none')
      return start >= from && start < to && max > 0 ? [new Date(start)] : [];
    const tz = event.time_zone;
    const wall = WallClock.read(start, tz);
    const minute = wall.hour * 60 + wall.minute;
    const first = start > from ? start : from;
    const begin = WallClock.read(new Date(first.getTime() - EventRepeat.DAY_MS), tz);
    const found: Date[] = [];
    for (let i = 0; i < EventRepeat.DAYS_MAX && found.length < max; i++) {
      const day = new Date(Date.UTC(begin.year, begin.month - 1, begin.day + i));
      const y = day.getUTCFullYear();
      const m = day.getUTCMonth() + 1;
      const d = day.getUTCDate();
      const at = WallClock.instant(y, m, d, minute, tz);
      if (at >= to) break;
      if (rule.until && WallClock.dayOf(at, tz) > rule.until) break;
      if (at < start || at < from) continue;
      if (rule.every === 'weekly' && !rule.weekdays?.includes(WallClock.read(at, tz).weekday))
        continue;
      if (rule.every === 'monthly' && d !== wall.day) continue;
      found.push(at);
    }
    return found;
  }
}
