import { TableEntity } from '../../platform';
import type { SiteApiNew, SiteApiRow } from '../hub.tables';

/** 앱이 알린 것 (site.api) */
export interface SiteApiGiven {
  readonly site: string;
  readonly name: string;
  readonly what: string;
  readonly plan: Readonly<Record<string, unknown>>;
}

// 컴퓨터 하나가 배운 읽기 API 하나 (hub.site_apis, 2026-12-26, docs/허브.md 8o장). 다시 배우면 칸을 바꾸고, 지운 것은 removed_at으로 남는다
export class SiteApi extends TableEntity<SiteApiRow, SiteApiNew> {
  /** 컴퓨터 하나에 둘 수 있는 수 */
  static readonly MAX = 200;

  static learn(
    spaceId: string,
    hubId: string,
    id: string,
    given: SiteApiGiven,
    now: Date,
  ): SiteApi {
    const at = { created_at: now, updated_at: now };
    return new SiteApi({ id, space_id: spaceId, hub_id: hubId, ...given, ...at }, true);
  }

  static restore(row: SiteApiRow): SiteApi {
    return new SiteApi(row);
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get removed(): boolean {
    return this.row.removed_at !== null && this.row.removed_at !== undefined;
  }

  /** 다시 배웠다. 지웠던 것이면 다시 쓴다 */
  relearn(given: SiteApiGiven, now: Date): void {
    this.put('site', given.site);
    this.put('name', given.name);
    this.put('what', given.what);
    this.put('plan', given.plan);
    this.put('removed_at', null);
    this.put('updated_at', now);
  }

  remove(now: Date): void {
    if (this.removed) return;
    this.put('removed_at', now);
    this.put('updated_at', now);
  }
}
