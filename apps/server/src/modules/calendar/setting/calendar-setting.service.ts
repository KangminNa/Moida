import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database } from '../../platform';
import type { SaveCalendarSettingInput } from './calendar-setting.input';
import { CalendarSettingRepository } from './calendar-setting.repository';
import type { CalendarSettingView } from './calendar-setting.view';

// 캘린더 설정 쓰기 (캘린더 C1). 관리자만. 처음 저장할 때 줄을 넣는다 (version 0 → 1)
@Injectable()
export class CalendarSettingService extends BaseService {
  constructor(db: Database) {
    super(db);
  }

  async save(actor: Actor, req: SaveCalendarSettingInput): Promise<CalendarSettingView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const now = new Date();
      const repo = new CalendarSettingRepository(tx);
      const setting = await repo.lockOf(spaceId, now);
      setting.assertVersion(req.version);
      setting.configure(req.changes, now);
      await repo.save(setting);
      return setting.view();
    });
  }
}
