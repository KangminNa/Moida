import { RuleViolation, type Unchecked, ValueList } from '../../platform';
import { SCHEDULE_MODE, type ScheduleRow } from '../task.tables';
import { SchedulePolicy } from './schedule.policy';

type WhenRow = Pick<
  ScheduleRow,
  'mode' | 'at_minute' | 'weekdays' | 'every_hours' | 'every_minutes' | 'run_at' | 'time_zone'
>;

// 스케줄이 언제 도는가: 주기의 칸이 맞는지 보고 다음 차례를 센다 (Schedule이 300줄을 넘지 않게 뗐다, 2026-12-31).
// 컴퓨터를 고른 스케줄(8r장)은 그 컴퓨터가 꺼져 있으면 정한 만큼 기다리고, 넘으면 그 차례를 건너뛴다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 시각 규칙 한 곳
export class ScheduleWhen {
  static readonly ALL_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
  /** 꺼진 컴퓨터를 기다리는 가장 긴 시간 */
  static readonly GRACE_MAX = 1440;
  /** 기다리지 않기로 했어도 이만큼은 본다: 앱이 막 켜졌거나 러너가 다시 붙는 중일 수 있다 */
  private static readonly GRACE_MIN = 5;
  private static readonly MINUTE_MS = 60_000;
  private static readonly DAY_MS = 86_400_000;
  private static readonly MINUTES_PER_DAY = 1440;

  /** 주기에 쓰는 칸만 남긴다: 매일이면 at_minute와 요일, N시간마다면 every_hours, N분마다면 every_minutes, 한 번이면 run_at */
  static check(given: Unchecked<WhenRow>, timed: boolean, enabled: boolean, now: Date): WhenRow {
    const { mode, at_minute: atMinute, weekdays, time_zone: timeZone, run_at: runAt } = given;
    if (!ValueList.has(SCHEDULE_MODE, mode))
      throw new RuleViolation(`주기는 ${SCHEDULE_MODE.join(' · ')} 중 하나예요`);
    SchedulePolicy.assertTimeZone(timeZone);
    const daily = mode === 'daily';
    if (daily && (atMinute === null || atMinute < 0 || atMinute >= ScheduleWhen.MINUTES_PER_DAY))
      throw new RuleViolation('매일이면 시각(00:00~23:59)이 있어야 해요');
    const days = [...new Set(weekdays)].sort((a, b) => a - b);
    if (daily && (days.length === 0 || days.some((d) => !ScheduleWhen.ALL_DAYS.includes(d))))
      throw new RuleViolation('요일을 하나 이상 골라 주세요 (월 1 ~ 일 7)');
    SchedulePolicy.assertInterval(mode, given.every_hours, given.every_minutes);
    const once = mode === 'once';
    if (once && runAt === null) throw new RuleViolation('한 번 실행이면 날짜와 시각이 있어야 해요');
    if (once && !timed) throw new RuleViolation('한 번 실행은 정한 시각에만 돌아요');
    if (once && enabled && runAt !== null && runAt.getTime() <= now.getTime())
      throw new RuleViolation('지난 시각이에요. 지금 뒤의 날짜 · 시각을 골라 주세요');
    return {
      mode,
      at_minute: daily ? atMinute : null,
      weekdays: daily ? days : ScheduleWhen.ALL_DAYS,
      every_hours: mode === 'hourly' ? given.every_hours : null,
      every_minutes: mode === 'minutely' ? given.every_minutes : null,
      run_at: once ? runAt : null,
      time_zone: timeZone,
    };
  }

  /** now보다 뒤의 첫 차례 */
  static next(r: Readonly<WhenRow>, now: Date): Date {
    if (r.mode === 'once') {
      if (r.run_at === null || r.run_at.getTime() <= now.getTime())
        throw new RuleViolation('지난 시각이에요. 지금 뒤의 날짜 · 시각을 골라 주세요');
      return r.run_at;
    }
    if (r.mode === 'minutely')
      return SchedulePolicy.nextMinutely(
        r.every_minutes ?? SchedulePolicy.MINUTES_MIN,
        r.time_zone,
        now,
      );
    return r.mode === 'daily'
      ? SchedulePolicy.nextDaily(r.at_minute ?? 0, r.weekdays, r.time_zone, now)
      : SchedulePolicy.nextHourly(r.every_hours ?? 1, r.time_zone, now);
  }

  /**
   * 이 차례(slot)를 그만 기다리는가: 기다릴 시간이 지났거나 다음 차례가 왔다. 그만두면 지금 볼 차례(이미 온 마지막 차례,
   * 없으면 다음 차례)를, 아직 기다리면 undefined를 돌려준다. 한 번 실행은 다음이 없어 null
   */
  static given(
    r: Readonly<WhenRow & Pick<ScheduleRow, 'grace_minutes'>>,
    slot: Date,
    now: Date,
  ): Date | null | undefined {
    const grace = Math.max(r.grace_minutes ?? ScheduleWhen.GRACE_MAX, ScheduleWhen.GRACE_MIN);
    const over = now.getTime() - slot.getTime() > grace * ScheduleWhen.MINUTE_MS;
    if (r.mode === 'once') return over ? null : undefined;
    let next = ScheduleWhen.next(r, slot);
    if (!over && next > now) return undefined;
    // 오래 꺼져 있었으면 하루 전부터만 센다
    const recent = new Date(now.getTime() - ScheduleWhen.DAY_MS);
    if (next < recent) next = ScheduleWhen.next(r, recent);
    for (let after = next; after <= now; after = ScheduleWhen.next(r, after)) next = after;
    return next;
  }
}
