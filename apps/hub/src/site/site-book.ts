import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BookFile } from '../book-file';
import type { ApiPlan } from './api-plan';

/** 배운 읽기 API 하나 (hub.site_apis). 쿠키 · 토큰 · 읽은 글은 없다 */
export interface SavedApi {
  readonly id: string;
  readonly site: string;
  readonly name: string;
  readonly what: string;
  readonly plan: ApiPlan;
}

/** 아직 서버가 받았다고 알리지 않은 것 */
interface Waiting {
  readonly id: string;
  readonly gone: boolean;
}

// 이 컴퓨터가 배운 API들 (docs/허브.md 8o장). 배우고 지우는 곳은 앱이고 서버는 받아 둔다.
// 서버가 목록을 다시 보내면 그것으로 맞추고, 서버가 아직 모르는 것만 앱의 것을 남긴다
export class SiteBook {
  private readonly apis: BookFile<SavedApi>;
  private readonly wait: BookFile<Waiting>;
  private send:
    | ((type: 'site.api' | 'site.api.off', data: Readonly<Record<string, unknown>>) => void)
    | null = null;
  /** 목록이 바뀌면 앱 화면에 알린다 */
  changed: () => void = () => {};

  constructor(home: string, mark: string) {
    this.apis = new BookFile(join(home, `apis-${mark}.json`), 'apis');
    this.wait = new BookFile(join(home, `apis-${mark}-wait.json`), 'wait');
  }

  get version(): string {
    return this.apis.version;
  }

  get list(): readonly SavedApi[] {
    return this.apis.list;
  }

  of(site: string): readonly SavedApi[] {
    return this.list.filter((a) => a.site === site);
  }

  /** 보낼 길이 생겼다: 지난번에 서버가 받지 못한 것을 다시 보낸다 */
  sendBy(send: NonNullable<SiteBook['send']>): void {
    this.send = send;
    for (const w of this.wait.list) this.tell(w);
  }

  put(api: SavedApi): void {
    const rest = this.list.filter((a) => a.id !== api.id);
    this.apis.put(this.version, [...rest, api]);
    this.note({ id: api.id, gone: false });
  }

  remove(id: string): void {
    if (!this.list.some((a) => a.id === id)) return;
    this.apis.put(
      this.version,
      this.list.filter((a) => a.id !== id),
    );
    this.note({ id, gone: true });
  }

  /** 서버의 목록 */
  take(version: string, list: readonly SavedApi[]): void {
    const there = new Map(list.map((a) => [a.id, a]));
    const own = new Map(this.list.map((a) => [a.id, a]));
    const wait = this.wait.list.filter(({ id, gone }) =>
      gone ? there.has(id) : !isDeepStrictEqual(there.get(id), own.get(id)),
    );
    for (const { id, gone } of wait) {
      const mine = own.get(id);
      if (gone) there.delete(id);
      else if (mine) there.set(id, mine);
    }
    this.wait.put(version, wait);
    this.apis.put(version, [...there.values()]);
    this.changed();
  }

  private note(one: Waiting): void {
    this.wait.put(this.version, [...this.wait.list.filter((w) => w.id !== one.id), one]);
    this.tell(one);
    this.changed();
  }

  private tell({ id, gone }: Waiting): void {
    const api = this.list.find((a) => a.id === id);
    if (gone) this.send?.('site.api.off', { id });
    else if (api) this.send?.('site.api', { ...api });
  }
}
