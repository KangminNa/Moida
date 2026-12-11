import { Injectable } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { CalendarNoticeService } from './calendar-notice.service';

// 일정 미리 알림 (캘린더 C1, EVERY_MS마다, AI 없음, 두 번 불려도 같게): 정한 분 전이 된 일정 차례마다 한 번 알린다
@Injectable()
export class CalendarReminderJob extends BaseJob {
  static readonly EVERY_MS = 60_000;
  readonly name = 'calendar.reminder';

  constructor(private readonly notices: CalendarNoticeService) {
    super();
  }

  async run(): Promise<void> {
    await this.notices.remind(new SystemActor(), new Date());
  }
}
