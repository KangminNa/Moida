import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, HostGate } from '../../platform';
import { CalendarFeedSecret } from './calendar-feed-secret.policy';
import type { CalendarSetting } from './calendar-setting';
import type { CalendarFeedInput, SaveCalendarSettingInput } from './calendar-setting.input';
import { CalendarSettingRepository } from './calendar-setting.repository';
import { CalendarFeedOpenedView, type CalendarSettingView } from './calendar-setting.view';

// 캘린더 설정 쓰기 (캘린더 C1). 관리자만. 처음 저장할 때 줄을 넣는다 (version 0 → 1).
// 폰 캘린더 구독 주소(C4)도 설정 줄의 칸이라 여기서 만들고 끈다
@Injectable()
export class CalendarSettingService extends BaseService {
  /** 구독 주소의 경로 (토큰 뒤에 .ics) */
  static readonly FEED_PATH = '/api/calendar/feed/';

  constructor(
    db: Database,
    private readonly gate: HostGate,
  ) {
    super(db);
  }

  async save(actor: Actor, req: SaveCalendarSettingInput): Promise<CalendarSettingView> {
    return this.change(actor, req.version, (setting, now) => setting.configure(req.changes, now));
  }

  /** 새 구독 주소. 있던 주소는 바로 막힌다 */
  async openFeed(actor: Actor, req: CalendarFeedInput): Promise<CalendarFeedOpenedView> {
    const token = CalendarFeedSecret.token();
    const settings = await this.change(actor, req.version, (setting, now) =>
      setting.openFeed(CalendarFeedSecret.hashOf(token), CalendarFeedSecret.prefixOf(token), now),
    );
    const origin = await this.gate.siteOrigin();
    const path = `${CalendarSettingService.FEED_PATH}${token}.ics`;
    return new CalendarFeedOpenedView(path, origin && `${origin}${path}`, settings);
  }

  /** 구독 주소를 끈다 */
  closeFeed(actor: Actor, req: CalendarFeedInput): Promise<CalendarSettingView> {
    return this.change(actor, req.version, (setting, now) => setting.closeFeed(now));
  }

  /** 공간의 설정 줄을 잠그고 본 version이 맞으면 바꾼다 */
  private change(
    actor: Actor,
    version: number,
    apply: (setting: CalendarSetting, now: Date) => void,
  ): Promise<CalendarSettingView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = new CalendarSettingRepository(tx);
      const setting = await repo.lockOf(spaceId, now);
      setting.assertVersion(version);
      apply(setting, now);
      await repo.save(setting);
      return setting.view();
    });
  }
}
