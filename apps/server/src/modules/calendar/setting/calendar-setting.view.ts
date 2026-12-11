import type { SettingRow } from '../calendar.tables';

/** GET · PUT api/calendar/settings (캘린더 C1). todayAt은 "HH:MM" (null = 아침 알림 끔), 처음 저장 전에는 version 0 */
export class CalendarSettingView {
  constructor(private readonly r: SettingRow) {}

  toJSON() {
    const r = this.r;
    const at = r.today_at;
    return {
      todayAt:
        at === null
          ? null
          : `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`,
      defaultRemind: r.default_remind,
      timeZone: r.time_zone,
      version: r.version,
    };
  }
}
