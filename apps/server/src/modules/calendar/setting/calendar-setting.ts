import {
  BaseEntity,
  type ColumnRules,
  RuleViolation,
  TableEntity,
  type Unchecked,
  WallClock,
} from '../../platform';
import type { SettingNew, SettingRow } from '../calendar.tables';
import { CalendarEvent } from '../event/calendar-event';
import { CalendarSettingView } from './calendar-setting.view';

// 캘린더 설정 (calendar.settings, 캘린더 C1 2026-12-11): 공간마다 한 줄, 없으면 기본값(아침 알림 8시 · 미리 알림 10분 전 ·
// Asia/Seoul)이고 version 0이다. 처음 저장할 때 넣는다 (알림 설정 NoticeSettings와 같은 방식)
export class CalendarSetting extends TableEntity<SettingRow, SettingNew> {
  static readonly TODAY_AT = 8 * 60;
  static readonly DEFAULT_REMIND: readonly number[] = [10];
  static readonly TIME_ZONE = 'Asia/Seoul';
  private static readonly MINUTES_PER_DAY = 1440;

  private static readonly RULES: ColumnRules<SettingRow> = {
    today_at: (value) => {
      if (value !== null && (!Number.isInteger(value) || value < 0 || value >= 1440))
        throw new RuleViolation('아침 알림 시각은 00:00~23:59예요');
      return value;
    },
    default_remind: (value) => {
      const minutes = [...new Set(value)].sort((a, b) => a - b);
      if (minutes.length > CalendarEvent.REMIND_COUNT)
        throw new RuleViolation(`미리 알림은 ${CalendarEvent.REMIND_COUNT}개까지예요`);
      return minutes;
    },
    time_zone: (value) => {
      WallClock.assertTimeZone(value);
      return value;
    },
  };

  /** 아직 줄이 없는 공간: 기본값, version 0 */
  static absent(spaceId: string, now: Date): CalendarSetting {
    return new CalendarSetting(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        today_at: CalendarSetting.TODAY_AT,
        default_remind: [...CalendarSetting.DEFAULT_REMIND],
        time_zone: CalendarSetting.TIME_ZONE,
        today_sent_on: null,
        feed_token_hash: null,
        feed_prefix: null,
        feed_made_at: null,
        version: 0,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: SettingRow): CalendarSetting {
    return new CalendarSetting(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get timeZone(): string {
    return this.row.time_zone;
  }

  get defaultRemind(): readonly number[] {
    return this.row.default_remind;
  }

  /** 관리자가 고친다 */
  configure(changes: Partial<Unchecked<SettingRow>>, now: Date): void {
    this.accept(changes, CalendarSetting.RULES);
    this.touch(now);
  }

  /**
   * 아침 알림을 보낼 차례인가: 켜져 있고, 오늘(시간대 기준) 아직 보내지 않았고, 정한 시각이 지났으면 그날("YYYY-MM-DD").
   * 시각에서 한 시간이 지났으면 그날은 건너뛴다 (서버가 멈춰 있다 깨어나 늦은 아침 알림을 몰아 보내지 않게)
   */
  todayDue(now: Date): string | null {
    const at = this.row.today_at;
    if (at === null) return null;
    const day = WallClock.dayOf(now, this.row.time_zone);
    if (this.row.today_sent_on === day) return null;
    const wall = WallClock.read(now, this.row.time_zone);
    const minute = wall.hour * 60 + wall.minute;
    return minute >= at && minute < Math.min(at + 60, CalendarSetting.MINUTES_PER_DAY) ? day : null;
  }

  /** 아침 알림을 보냈다 */
  markToday(day: string, now: Date): void {
    this.put('today_sent_on', day);
    this.touch(now);
  }

  /** 폰 캘린더 구독 주소를 만든다 (C4). 있던 주소는 해시가 바뀌어 바로 막힌다 */
  openFeed(tokenHash: string, prefix: string, now: Date): void {
    this.put('feed_token_hash', tokenHash);
    this.put('feed_prefix', prefix);
    this.put('feed_made_at', now);
    this.touch(now);
  }

  /** 구독 주소를 끈다 */
  closeFeed(now: Date): void {
    this.put('feed_token_hash', null);
    this.put('feed_prefix', null);
    this.put('feed_made_at', null);
    this.touch(now);
  }

  view(): CalendarSettingView {
    return new CalendarSettingView(this.row);
  }

  private touch(now: Date): void {
    if (this.isNew) this.put('version', 1);
    this.put('updated_at', now);
  }
}
