import { ChangeSignal, TableRepository } from '../../platform';
import { Hub } from '../computer/hub';
import { grants } from '../hub.schema';
import type { GrantRow } from '../hub.tables';
import { HubGrant } from './hub-grant';

// hub.grants ↔ HubGrant
export class HubGrantRepository extends TableRepository<GrantRow, HubGrant> {
  protected readonly table = grants;
  protected readonly noun = '허브 권한';

  protected toEntity(row: GrantRow): HubGrant {
    return HubGrant.restore(row);
  }

  /** 같은 허브 · 손 · 대상의 살아 있는 권한 (잠근다) */
  async liveLike(grant: HubGrant): Promise<HubGrant[]> {
    const rows = await this.sql<GrantRow[]>`
      SELECT * FROM hub.grants WHERE hub_id = ${grant.hubId} AND revoked_at IS NULL FOR UPDATE`;
    return rows.map((r) => HubGrant.restore(r)).filter((g) => g.sameAs(grant));
  }

  /** 그 허브의 거두지 않은 권한 (O5b: 허락이 이 안인지) */
  async liveOf(hubId: string): Promise<HubGrant[]> {
    const rows = await this.sql<GrantRow[]>`
      SELECT * FROM hub.grants WHERE hub_id = ${hubId} AND revoked_at IS NULL`;
    return rows.map((r) => HubGrant.restore(r));
  }

  /** 주기 · 거두기 · 끄기 · 다시 켜기: 웹에 알린다 */
  protected override async saveParts(grant: HubGrant): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(grant.spaceId, Hub.SIGNAL, grant.hubId)]);
  }
}
