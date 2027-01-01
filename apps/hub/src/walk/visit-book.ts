import type { BookFile } from '../book-file';
import { LabelBook } from '../label-book';

/** 일한 사이트 하나. 이 컴퓨터에만 두고 서버로 보내지 않는다 */
export interface SiteVisits {
  readonly site: string;
  /** 처음 화면의 주소. 어느 화면에서 일했는지는 적지 않는다 */
  readonly url: string;
  readonly at: readonly string[];
  /** 권한 것을 "괜찮아요"로 넘겼다. 다시 권하지 않는다 */
  readonly no?: true;
}

export interface OftenSite {
  readonly site: string;
  readonly url: string;
  readonly times: number;
}

const DAYS = 14;
/** 이보다 많이 일한 곳만 자주 쓰는 곳이다 */
const MORE_THAN = 3;
/** 이 안에 이어서 한 것은 한 번으로 센다 */
const GAP_MS = 30 * 60_000;
const SITES_MAX = 200;
const DAY_MS = 24 * 60 * 60_000;

// 자주 쓰는 곳 (docs/MCP.md 13.9): 시킨 일로 브라우저에서 일한 사이트와 그때를 센다.
// 사람이 스스로 들어간 사이트는 보지 않는다
export class VisitBook {
  constructor(private readonly file: BookFile<SiteVisits>) {}

  /** 그 사이트에서 일을 하나 끝냈다 */
  came(raw: string, now: Date = new Date()): void {
    const url = URL.parse(raw);
    const site = LabelBook.site(raw);
    if (!url || !site) return;
    const was = this.file.list.find((v) => v.site === site);
    const at = (was?.at ?? []).filter((t) => now.getTime() - Date.parse(t) < DAYS * DAY_MS);
    const last = at.at(-1);
    if (!last || now.getTime() - Date.parse(last) >= GAP_MS) at.push(now.toISOString());
    this.put({ ...was, site, url: `${url.origin}/`, at });
  }

  /** 자주 일한 곳. 많이 한 것부터, 넘긴 곳은 빼고 */
  often(now: Date = new Date()): OftenSite[] {
    return this.file.list
      .filter((v) => !v.no)
      .map(({ site, url, at }) => ({
        ...{ site, url },
        times: at.filter((t) => now.getTime() - Date.parse(t) < DAYS * DAY_MS).length,
      }))
      .filter((v) => v.times > MORE_THAN)
      .sort((a, b) => b.times - a.times);
  }

  decline(site: string): void {
    const was = this.file.list.find((v) => v.site === site);
    if (was) this.put({ ...was, no: true });
  }

  private put(one: SiteVisits): void {
    // 넘긴 것은 밀려나지 않게 앞에 둔다
    const rest = this.file.list.filter((v) => v.site !== one.site);
    const all = [one, ...rest].sort((a, b) => Number(!!b.no) - Number(!!a.no));
    this.file.put('local', all.slice(0, SITES_MAX));
  }
}
