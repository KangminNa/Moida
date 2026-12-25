import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DownloadPlace } from './cdp-downloads';
import { SiteRoute } from './site-route';

type Saved = { id: string; port: number; origins: string[]; wide: boolean };

// 러너가 만든 일의 컨텍스트와 그 나가는 길 (SiteRoute). 브라우저는 러너보다 오래 산다: 러너만 다시 뜨면(배포)
// 승인을 기다리던 탭의 프록시가 사라져 그 탭이 아무 데도 닿지 못한다. 그래서 컨텍스트 · 포트 · 출처를
// 브라우저와 함께 보는 폴더에 적어 두고, 다시 떴을 때 같은 포트로 잇는다. 비밀값은 적지 않는다.
export class SiteRoutes {
  static readonly FILE = '.moida-routes.json';
  private readonly routes = new Map<string, SiteRoute>();

  constructor(
    /** 적어 둘 파일. 없으면 적지 않는다 (개발 · 테스트) */
    private readonly file: string | null = null,
  ) {}

  /** 브라우저와 함께 보는 폴더 (내려받기 자리) 안의 파일 */
  static fileIn(place: DownloadPlace | null): string | null {
    return place ? join(place.runnerDir, SiteRoutes.FILE) : null;
  }

  has(id: string): boolean {
    return this.routes.has(id);
  }

  get(id: string): SiteRoute | null {
    return this.routes.get(id) ?? null;
  }

  get ids(): readonly string[] {
    return [...this.routes.keys()];
  }

  async add(id: string, route: SiteRoute): Promise<void> {
    this.routes.set(id, route);
    await this.save();
  }

  async drop(id: string): Promise<void> {
    const route = this.routes.get(id);
    this.routes.delete(id);
    await route?.close();
    await this.save();
  }

  /** 넓히거나 좁힌 것을 적는다 */
  async save(): Promise<void> {
    if (this.file === null) return;
    const rows: Saved[] = [...this.routes].map(([id, r]) => ({
      id,
      port: r.port,
      origins: [...r.origins],
      wide: r.wide,
    }));
    const next = `${this.file}.next`;
    try {
      await writeFile(next, JSON.stringify(rows), { mode: 0o600 });
      await rename(next, this.file);
    } catch {
      // 적지 못해도 도는 일은 그대로 (러너가 다시 뜨면 남은 탭을 잇지 못할 뿐이다)
    }
  }

  /** 앞 러너가 남긴 컨텍스트를 같은 포트로 잇는다. alive: 지금 브라우저에 있는 컨텍스트. 잇지 못한 것을 돌려준다 */
  async restore(alive: readonly string[]): Promise<string[]> {
    const lost: string[] = [];
    for (const row of await this.read()) {
      if (this.routes.has(row.id) || !alive.includes(row.id)) continue;
      try {
        this.routes.set(row.id, await SiteRoute.open(row.origins, row.port, row.wide));
      } catch {
        lost.push(row.id);
      }
    }
    return lost;
  }

  /** 프록시를 모두 닫는다. 적어 둔 것은 남긴다 (다음 러너가 잇는다) */
  async close(): Promise<void> {
    const all = [...this.routes.values()];
    this.routes.clear();
    await Promise.all(all.map((r) => r.close()));
  }

  private async read(): Promise<Saved[]> {
    if (this.file === null) return [];
    const raw: unknown = await readFile(this.file, 'utf8').then(JSON.parse, () => []);
    return (Array.isArray(raw) ? (raw as Partial<Saved>[]) : []).filter(
      (r): r is Saved =>
        typeof r?.id === 'string' &&
        Number.isInteger(r.port) &&
        Array.isArray(r.origins) &&
        r.origins.every((o) => typeof o === 'string') &&
        typeof r.wide === 'boolean',
    );
  }
}
