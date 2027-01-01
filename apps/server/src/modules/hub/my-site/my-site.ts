import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { SiteNew, SiteRow } from '../hub.tables';

// 사람이 더한 사이트 하나 (hub.sites, 2027-01-01, docs/MCP.md 13장). 그 컴퓨터의 Chrome에서 쓰는 곳의 이름과 주소뿐이다.
// 로그인은 Chrome에 있고 서버에 오지 않는다. 주소에 로그인 값이 섞여 들어오지 않게 ?와 # 뒤는 버린다
export class MySite extends TableEntity<SiteRow, SiteNew> {
  /** 컴퓨터 하나에 둘 수 있는 수 */
  static readonly MAX = 50;
  private static readonly URL_MAX = 300;

  static open(spaceId: string, hubId: string, name: string, address: string, now: Date): MySite {
    const url = MySite.addressOf(address);
    return new MySite(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        name: name.replace(/\s+/g, ' ').trim() || url.host,
        url: url.toString(),
        site: url.host,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: SiteRow): MySite {
    return new MySite(row);
  }

  /** 사람이 적은 주소. https://는 빼고 적어도 된다 */
  private static addressOf(address: string): URL {
    const text = address.trim();
    const full = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
    const url = URL.canParse(full) ? new URL(full) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password)
      throw new RuleViolation('사이트 주소를 적어 주세요 (예: https://mail.example.com)');
    url.search = '';
    url.hash = '';
    if (url.toString().length > MySite.URL_MAX)
      throw new RuleViolation(`주소는 ${MySite.URL_MAX}자까지예요`);
    return url;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get site(): string {
    return this.row.site;
  }

  remove(now: Date): void {
    if (!this.row.removed_at) this.put('removed_at', now);
  }
}
