import type { SiteApiRow } from '../hub.tables';

/** 컴퓨터 하나에 보내는 배운 API 모두 (down apis) */
export class HubSiteApisView {
  constructor(
    readonly version: string,
    private readonly rows: readonly SiteApiRow[],
  ) {}

  toJSON() {
    return {
      version: this.version,
      apis: this.rows.map(({ id, site, name, what, plan }) => ({ id, site, name, what, plan })),
    };
  }
}
