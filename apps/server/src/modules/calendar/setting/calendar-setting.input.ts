import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { SettingRow } from '../calendar.tables';
import { CalendarEvent } from '../event/calendar-event';

/** 관리자가 정하는 칸. 보내지 않은 칸은 그대로 */
const COLUMNS: ColumnReaders<SettingRow> = {
  /** "HH:MM" · null(끔) */
  today_at: (f, n) => {
    const text = f.optionalText(n, 5);
    if (text === null) return null;
    const hit = /^(\d{2}):(\d{2})$/.exec(text);
    if (!hit) {
      f.reject(n, 'HH:MM이어야 해요');
      return undefined;
    }
    return Number(hit[1]) * 60 + Number(hit[2]);
  },
  default_remind: (f, n) =>
    f.optionalIntegerList(n, CalendarEvent.REMIND_COUNT, 0, CalendarEvent.REMIND_MAX) ?? [],
  time_zone: (f, n) => f.text(n, 64),
};

/** PUT /api/calendar/settings { version, todayAt?, defaultRemind?, timeZone? }. 처음 저장할 때 version은 0, 고칠 때는 본 version */
export class SaveCalendarSettingInput extends BaseRequest {
  private constructor(
    readonly version: number,
    readonly changes: Partial<Unchecked<SettingRow>>,
  ) {
    super();
  }

  static from(raw: unknown): SaveCalendarSettingInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new SaveCalendarSettingInput(f.integer('version', 0, 2_147_483_647), f.columns(COLUMNS)),
    );
  }
}

/** POST · DELETE /api/calendar/feed { version } (캘린더 C4): 폰 캘린더 구독 주소를 만들기 · 끄기. 처음은 version 0 */
export class CalendarFeedInput extends BaseRequest {
  private constructor(readonly version: number) {
    super();
  }

  static from(raw: unknown): CalendarFeedInput {
    return BaseRequest.read(
      raw,
      (f) => new CalendarFeedInput(f.integer('version', 0, 2_147_483_647)),
    );
  }
}
