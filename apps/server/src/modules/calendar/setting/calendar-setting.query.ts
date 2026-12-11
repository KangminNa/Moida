import { Injectable } from '@nestjs/common';
import { type Actor, AgentActor, BaseQuery } from '../../platform';
import { settings } from '../calendar.schema';
import { CalendarSetting } from './calendar-setting';
import { CalendarSettingView } from './calendar-setting.view';

// 캘린더 설정 읽기 (캘린더 C1). 줄이 없으면 기본값
@Injectable()
export class CalendarSettingQuery extends BaseQuery {
  /** GET api/calendar/settings */
  async get(actor: Actor): Promise<CalendarSettingView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const row = await this.row(settings, { space_id: spaceId });
    return row ? new CalendarSettingView(row) : CalendarSetting.absent(spaceId, new Date()).view();
  }

  /** 새 일정의 미리 알림 기본값 */
  async defaultRemind(actor: Actor): Promise<readonly number[]> {
    // 에이전트도 (calendar_put의 만들기, C3)
    if (!(actor instanceof AgentActor)) actor.assertOwnerOrSystem();
    const row = await this.row(settings, { space_id: actor.requireSpace() });
    return row?.default_remind ?? CalendarSetting.DEFAULT_REMIND;
  }
}
