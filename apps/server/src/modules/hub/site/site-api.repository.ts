import { TableRepository } from '../../platform';
import { siteApis } from '../hub.schema';
import type { SiteApiRow } from '../hub.tables';
import { SiteApi } from './site-api';

// hub.site_apis ↔ SiteApi
export class SiteApiRepository extends TableRepository<SiteApiRow, SiteApi> {
  protected readonly table = siteApis;
  protected readonly noun = 'API';

  protected toEntity(row: SiteApiRow): SiteApi {
    return SiteApi.restore(row);
  }

  /** 같은 이름으로 배운 지금 것 */
  async lockName(hubId: string, site: string, name: string): Promise<SiteApi | null> {
    const rows = await this.sql<SiteApiRow[]>`
      SELECT * FROM hub.site_apis
      WHERE hub_id = ${hubId} AND site = ${site} AND name = ${name} AND removed_at IS NULL
      FOR UPDATE`;
    return this.maybeOne(rows);
  }

  async countOf(hubId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.site_apis
      WHERE hub_id = ${hubId} AND removed_at IS NULL`;
    return row?.n ?? 0;
  }
}
