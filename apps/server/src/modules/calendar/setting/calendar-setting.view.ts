import type { SettingRow } from '../calendar.tables';

/**
 * GET · PUT api/calendar/settings (캘린더 C1). todayAt은 "HH:MM" (null = 아침 알림 끔), 처음 저장 전에는 version 0.
 * feed는 폰 캘린더 구독 주소(C4)가 켜졌는지와 앞부분만 (원문은 만든 응답에 한 번)
 */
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
      feed: {
        on: r.feed_token_hash !== null,
        prefix: r.feed_prefix,
        madeAt: r.feed_made_at?.toISOString() ?? null,
      },
      version: r.version,
    };
  }
}

/** POST api/calendar/feed (C4): 새 구독 주소. url은 사이트 주소를 정하기 전이면 null (화면이 지금 출처에 path를 붙인다). 원문은 여기 한 번 */
export class CalendarFeedOpenedView {
  constructor(
    private readonly path: string,
    private readonly url: string | null,
    private readonly settings: CalendarSettingView,
  ) {}

  toJSON() {
    return { path: this.path, url: this.url, settings: this.settings.toJSON() };
  }
}
