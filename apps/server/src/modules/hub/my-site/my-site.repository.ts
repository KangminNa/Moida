import { TableRepository } from '../../platform';
import { sites } from '../hub.schema';
import type { SiteRow } from '../hub.tables';
import { MySite } from './my-site';

// hub.sites ↔ MySite
export class MySiteRepository extends TableRepository<SiteRow, MySite> {
  protected readonly table = sites;
  protected readonly noun = '사이트';

  protected toEntity(row: SiteRow): MySite {
    return MySite.restore(row);
  }

  /** 그 컴퓨터에 지금 있는 것 */
  async liveOf(hubId: string): Promise<MySite[]> {
    const rows = await this.sql<SiteRow[]>`
      SELECT * FROM hub.sites WHERE hub_id = ${hubId} AND removed_at IS NULL ORDER BY id`;
    return rows.map((r) => this.toEntity(r));
  }
}
