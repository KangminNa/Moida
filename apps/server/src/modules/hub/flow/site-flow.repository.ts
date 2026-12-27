import { TableRepository } from '../../platform';
import { siteFlows } from '../hub.schema';
import type { SiteFlowRow } from '../hub.tables';
import { SiteFlow } from './site-flow';

// hub.site_flows ↔ SiteFlow
export class SiteFlowRepository extends TableRepository<SiteFlowRow, SiteFlow> {
  protected readonly table = siteFlows;
  protected readonly noun = '자동화';

  protected toEntity(row: SiteFlowRow): SiteFlow {
    return SiteFlow.restore(row);
  }

  /** 이 컴퓨터가 확인하는 것들 */
  lockLive(hubId: string): Promise<SiteFlow[]> {
    return this.find({ hub_id: hubId, removed_at: null }, { order: ['id'], lock: true });
  }

  /** 웹에서 바꿨는데 앱이 아직 모르는 것들 */
  lockUntold(hubId: string): Promise<SiteFlow[]> {
    return this.find({ hub_id: hubId, told: false }, { order: ['id'], lock: true });
  }
}
