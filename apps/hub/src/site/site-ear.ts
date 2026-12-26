import type { PageWire } from '../page/page-wire';
import type { Finder } from './api-learn';
import type { SiteCall } from './site-call';
import { SiteTab } from './site-tab';

// 사이트 하나를 쓰는 동안 오간 요청 듣기 (docs/허브.md 8o장). 열린 탭 모두에 붙고 새로 열린 탭도 따라간다.
// 들은 것은 메모리에만 있고 10분이 지나면 버린다

const LOOK_MS = 300;
const LONG_MS = 10 * 60_000;

/** 같은 회사의 주소인가: www.example.com과 api.example.com. 남의 회사(광고 · 통계)의 요청은 배우지 않는다 */
export function kin(site: string, host: string): boolean {
  if (site === host) return true;
  const a = base(site);
  return a !== null && a === base(host);
}

function base(host: string): string | null {
  const name = host.replace(/:\d+$/, '').replace(/\.$/, '');
  const parts = name.split('.');
  if (parts.length < 2 || /^[\d.]+$/.test(name) || name.startsWith('[')) return null;
  const wide = parts.at(-1)?.length === 2 && (parts.at(-2)?.length ?? 0) <= 3;
  const keep = wide ? 3 : 2;
  return parts.length < keep ? null : parts.slice(-keep).join('.');
}

export class SiteEar {
  private readonly tabs = new Map<string, SiteTab>();
  /** 붙지 못한 탭은 다시 붙지 않는다 */
  private readonly tried = new Set<string>();
  private readonly timer: NodeJS.Timeout;
  private readonly tired: NodeJS.Timeout;
  private looking: Promise<void> = Promise.resolve();
  private over = false;

  private constructor(
    private readonly wire: PageWire,
    readonly site: string,
  ) {
    this.timer = setInterval(() => this.again(), LOOK_MS);
    this.tired = setTimeout(() => void this.close(), LONG_MS);
    this.timer.unref();
    this.tired.unref();
  }

  static async open(wire: PageWire, site: string): Promise<SiteEar> {
    const ear = new SiteEar(wire, site);
    ear.again();
    await ear.looking;
    return ear;
  }

  /** 지금 듣는 탭 수 */
  get size(): number {
    return this.tabs.size;
  }

  get closed(): boolean {
    return this.over || this.wire.closed;
  }

  /** 지금까지 들은 것 */
  async calls(): Promise<SiteCall[]> {
    const tabs = [...this.tabs.values()];
    await Promise.all(tabs.map((t) => t.settled()));
    return tabs
      .flatMap((t) => t.calls)
      .filter((c) => kin(this.site, new URL(c.url).host))
      .sort((a, b) => a.at - b.at);
  }

  /** 값이 있는 자리 찾기: 탭마다 묻고 처음 찾은 자리 */
  readonly find: Finder = async (hunts) => {
    const all = await Promise.all(
      [...this.tabs.values()].map((t) => t.hunt(hunts).catch(() => [])),
    );
    return hunts.map((_, i) => all.map((spots) => spots[i]).find((s) => s) ?? null);
  };

  async close(): Promise<void> {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    clearTimeout(this.tired);
    await this.looking;
    await Promise.all([...this.tabs.values()].map((t) => t.close()));
    this.tabs.clear();
  }

  private again(): void {
    this.looking = this.looking.then(() => this.look()).catch(() => {});
  }

  private async look(): Promise<void> {
    if (this.closed) return;
    for (const id of await SiteTab.at(this.wire, this.site)) {
      if (this.tried.has(id)) continue;
      this.tried.add(id);
      const tab = await SiteTab.open(this.wire, id);
      await tab.listen();
      this.tabs.set(id, tab);
    }
  }
}
