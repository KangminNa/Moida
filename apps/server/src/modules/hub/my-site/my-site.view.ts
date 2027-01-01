/** 사이트 한 줄. 컴퓨터 목록(HubView)의 sites와 같은 모양이다 */
interface SiteHere {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly site: string;
  readonly reads: readonly string[];
  readonly watchMinutes: number | null;
}

/** sites_here · site_add · site_remove의 답: 그 컴퓨터의 사이트. 앱이 아직 서버에 컴퓨터를 알리지 않았으면 빈 목록 */
export class SitesHereView {
  constructor(private readonly sites: readonly SiteHere[]) {}

  toJSON() {
    return { sites: this.sites };
  }
}
