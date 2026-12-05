import { TableRepository } from '../../platform';
import { penpotMembers, penpotSettings } from '../workshop.schema';
import type { PenpotMemberRow, PenpotSettingRow } from '../workshop.tables';
import { PenpotMember } from './penpot-member';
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

// workshop.penpot_members ↔ PenpotMember
export class PenpotMemberRepository extends TableRepository<PenpotMemberRow, PenpotMember> {
  protected readonly table = penpotMembers;
  protected readonly noun = 'Penpot 맞추기 상태';

  protected toEntity(row: PenpotMemberRow): PenpotMember {
    return PenpotMember.restore(row);
  }

  /** 작업의 줄들 (잠금) */
  ofRoom(roomId: string): Promise<PenpotMember[]> {
    return this.find({ room_id: roomId }, { order: ['id'], lock: true });
  }

  /** 서버 키 교체: 모든 줄 */
  all(): Promise<PenpotMember[]> {
    return this.find({}, { order: ['id'], lock: true });
  }

  async remove(ids: readonly string[]): Promise<void> {
    if (ids.length > 0) await this.sql`DELETE FROM workshop.penpot_members WHERE id = ANY(${ids})`;
  }
}
