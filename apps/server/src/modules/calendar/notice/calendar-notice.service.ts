import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  CalendarFeeds,
  Database,
  Notices,
  WallClock,
} from '../../platform';
import type { EventOccurrence } from '../event/calendar-event.query';
import { CalendarEventQuery } from '../event/calendar-event.query';
import { CalendarEventRepository } from '../event/calendar-event.repository';
import { CalendarSettingRepository } from '../setting/calendar-setting.repository';
import { CalendarNotices } from './calendar-notices';
import { TodayBrief } from './today-brief.policy';

// 캘린더의 알림 두 가지 (캘린더 C1, AI 없음). 둘 다 서버 자신(SystemActor)이 작업에서 부르고 두 번 불려도 같다.
//   미리 알림: 정한 분 전에 일정마다 한 번 (calendar.reminder_marks)
//   아침 알림: 설정의 시각에 하루 한 번, 오늘 일정 · 자동화 · 기다리는 승인 · 도는 끝까지 모드 (calendar.settings.today_sent_on)
// 알림의 경로 · 조용한 시간은 platform의 알림 설정이 정한다
@Injectable()
export class CalendarNoticeService extends BaseService {
  /** 늦게 깨어났을 때 보내는 미리 알림의 폭 (그보다 지난 것은 보내지 않는다) */
  static readonly CATCH_UP_MS = 10 * 60_000;

  constructor(
    db: Database,
    private readonly events: CalendarEventQuery,
    private readonly feeds: CalendarFeeds,
  ) {
    super(db);
  }

  /** 지금 보낼 미리 알림들을 보낸다. 보낸 수 */
  async remind(actor: Actor, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    let sent = 0;
    for (const due of await this.events.dueReminders(actor, now, CalendarNoticeService.CATCH_UP_MS))
      await this.transaction(async (tx) => {
        const fresh = await new CalendarEventRepository(tx).markReminded(
          due.row.id,
          due.at,
          due.minutes,
        );
        if (!fresh) return;
        await new Notices(tx).post(CalendarNotices.reminder(due, due.minutes));
        sent++;
      });
    return sent;
  }

  /** 아침 알림을 보낼 공간마다 보낸다. 보낸 공간 수 */
  async today(actor: Actor, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    const spaces = new Set([
      ...(await this.events.spaces(actor)),
      ...(await this.feeds.spaces(actor)),
    ]);
    let sent = 0;
    for (const spaceId of spaces) if (await this.todayOf(actor, spaceId, now)) sent++;
    return sent;
  }

  private async todayOf(actor: Actor, spaceId: string, now: Date): Promise<boolean> {
    return this.transaction(async (tx) => {
      const repo = new CalendarSettingRepository(tx);
      const setting = await repo.lockOf(spaceId, now);
      const day = setting.todayDue(now);
      if (day === null) return false;
      const [y, m, d] = day.split('-').map(Number) as [number, number, number];
      const from = WallClock.instant(y, m, d, 0, setting.timeZone);
      const to = WallClock.instant(y, m, d + 1, 0, setting.timeZone);
      const found: EventOccurrence[] = await this.events.overlapping(actor, spaceId, from, to);
      const feeds = await this.feeds.feeds(actor, spaceId, from, to);
      const brief = await this.feeds.brief(actor, spaceId);
      const text = TodayBrief.of(found, feeds, brief, setting.timeZone);
      // 알릴 것이 하나도 없는 날은 알리지 않는다 (날은 적어 두어 다시 보지 않는다)
      if (text !== null) await new Notices(tx).post(CalendarNotices.today(spaceId, day, text));
      setting.markToday(day, now);
      await repo.save(setting);
      return true;
    });
  }
}
