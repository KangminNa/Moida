import { Injectable } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { CalendarNoticeService } from './calendar-notice.service';

// 아침 알림 (캘린더 C1, EVERY_MS마다, AI 없음, 두 번 불려도 같게): 공간마다 설정의 시각이 지나면 하루 한 번
@Injectable()
export class CalendarTodayJob extends BaseJob {
  static readonly EVERY_MS = 60_000;
  readonly name = 'calendar.today';

  constructor(private readonly notices: CalendarNoticeService) {
    super();
  }

  async run(): Promise<void> {
    await this.notices.today(new SystemActor(), new Date());
  }
}
