import { ChangeSignal, TableRepository } from '../../platform';
import { Hub } from '../computer/hub';
import { shares } from '../hub.schema';
import type { ShareRow } from '../hub.tables';
import { HubShare } from './hub-share';

// hub.shares ↔ HubShare
export class HubShareRepository extends TableRepository<ShareRow, HubShare> {
  protected readonly table = shares;
  protected readonly noun = '허락';

  protected toEntity(row: ShareRow): HubShare {
    return HubShare.restore(row);
  }

  /** 거두지 않은 같은 사람 · 손 · 대상의 허락 (기한이 지난 것도, 잠근다) */
  async liveLike(share: HubShare): Promise<HubShare[]> {
    const rows = await this.sql<ShareRow[]>`
      SELECT * FROM hub.shares WHERE hub_id = ${share.hubId} AND revoked_at IS NULL FOR UPDATE`;
    return rows.map((r) => HubShare.restore(r)).filter((s) => s.sameAs(share));
  }

  /** 한 사람이 받은 거두지 않은 허락 모두 (내보낼 때, 잠근다) */
  async liveOf(spaceId: string, personId: string): Promise<HubShare[]> {
    const rows = await this.sql<ShareRow[]>`
      SELECT * FROM hub.shares WHERE space_id = ${spaceId} AND person_id = ${personId}
        AND revoked_at IS NULL ORDER BY id FOR UPDATE`;
    return rows.map((r) => HubShare.restore(r));
  }

  /** 주기 · 거두기: 웹에 알린다 */
  protected override async saveParts(share: HubShare): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(share.spaceId, Hub.SIGNAL, share.hubId)]);
  }
}
