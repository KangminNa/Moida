import { TableRepository } from '../../platform';
import { penpotSettings } from '../workshop.schema';
import type { PenpotSettingRow } from '../workshop.tables';
import { PenpotSetting } from './penpot-setting';

// workshop.penpot_settings ↔ PenpotSetting
export class PenpotSettingRepository extends TableRepository<PenpotSettingRow, PenpotSetting> {
  protected readonly table = penpotSettings;
  protected readonly noun = 'Penpot 설정';

  protected toEntity(row: PenpotSettingRow): PenpotSetting {
    return PenpotSetting.restore(row);
  }

  /** 공간의 설정 (잠금). 없으면 null */
  ofSpace(spaceId: string, lock = false): Promise<PenpotSetting | null> {
    return this.findOne({ space_id: spaceId }, { lock });
  }

  /** 서버 키 교체: 모든 공간 */
  all(): Promise<PenpotSetting[]> {
    return this.find({}, { order: ['id'], lock: true });
  }
}
