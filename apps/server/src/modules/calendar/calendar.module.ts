import { Module, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, EventCatalog } from '../platform';
import events from './calendar.events.json';
import { CalendarTools } from './calendar-tools';
import { CalendarController, CalendarEventController } from './event/calendar-event.api';
import { CalendarEventQuery } from './event/calendar-event.query';
import { CalendarEventService } from './event/calendar-event.service';
import { CalendarNoticeService } from './notice/calendar-notice.service';
import { CalendarNotices } from './notice/calendar-notices';
import { CalendarReminderJob } from './notice/calendar-reminder.job';
import { CalendarTodayJob } from './notice/calendar-today.job';
import { CalendarFeedController } from './setting/calendar-feed.api';
import { CalendarSettingController } from './setting/calendar-setting.api';
import { CalendarSettingQuery } from './setting/calendar-setting.query';
import { CalendarSettingService } from './setting/calendar-setting.service';

// 캘린더 (2026-12-11 C1, docs/기획서.md 결정): 관리자의 일정 · 반복 · 미리 알림과 아침 알림.
// 자동화 · 끝까지 모드의 시각은 task가 platform CalendarFeeds에 등록해 함께 보인다 (calendar는 task를 가져오지 않는다)
@Module({
  providers: [
    CalendarEventQuery,
    CalendarEventService,
    CalendarSettingQuery,
    CalendarSettingService,
    CalendarNoticeService,
    CalendarNotices,
    CalendarReminderJob,
    CalendarTodayJob,
    CalendarTools,
    ...CalendarTools.PROVIDERS,
  ],
  controllers: [
    CalendarController,
    CalendarEventController,
    CalendarSettingController,
    CalendarFeedController,
  ],
  exports: [CalendarTools],
})
export class CalendarModule implements OnModuleInit {
  constructor(
    private readonly workers: CoreWorkers,
    private readonly reminders: CalendarReminderJob,
    private readonly today: CalendarTodayJob,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('calendar', events);
    this.workers.every(this.reminders, CalendarReminderJob.EVERY_MS);
    this.workers.every(this.today, CalendarTodayJob.EVERY_MS);
  }
}
