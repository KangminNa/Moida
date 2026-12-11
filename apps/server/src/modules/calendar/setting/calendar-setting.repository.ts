import { TableRepository } from '../../platform';
import { settings } from '../calendar.schema';
import type { SettingRow } from '../calendar.tables';
import { CalendarSetting } from './calendar-setting';

// calendar.settings ↔ CalendarSetting (캘린더 C1). 공간마다 한 줄이고 없으면 기본값으로 시작한다
export class CalendarSettingRepository extends TableRepository<SettingRow, CalendarSetting> {
  protected readonly table = settings;
  protected readonly noun = '캘린더 설정';

  protected toEntity(row: SettingRow): CalendarSetting {
    return CalendarSetting.restore(row);
  }

  /** 공간의 설정을 잠근다. 줄이 없을 수 있어 공간마다 advisory 잠금을 먼저 잡고, 없으면 기본값 (처음 저장할 때 넣는다) */
  async lockOf(spaceId: string, now: Date): Promise<CalendarSetting> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`calendar.settings:${spaceId}`}, 0))`;
    return (
      (await this.findOne({ space_id: spaceId }, { lock: true })) ??
      CalendarSetting.absent(spaceId, now)
    );
  }
}
