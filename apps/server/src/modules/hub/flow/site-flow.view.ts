import type { HubRow, SiteFlowRow } from '../hub.tables';

export type SiteFlowLine = SiteFlowRow & { hub_name: HubRow['name'] };

/** 스케줄 화면에 보이는, 앱이 확인하는 사이트들. 읽은 글 · 수는 없다 */
export class SiteFlowListView {
  constructor(private readonly rows: readonly Readonly<SiteFlowLine>[]) {}

  toJSON() {
    return {
      flows: this.rows.map((r) => ({
        /** 스케줄의 flowId */
        id: r.id,
        hubName: r.hub_name,
        site: r.site,
        everyMinutes: r.every_minutes,
        state: r.state,
        /** 쉬거나 멈춘 까닭: login · tab · chrome · slow · no_grant · paused · changed · api_gone. 확인 중이면 null */
        reason: r.reason,
      })),
    };
  }
}
