import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// 뒤에서 되지 않는 앱 기억하기 (2026-12-28, docs/허브.md 5i-4장). 창이 검게만 찍히거나 어느 자리도 눌리지 않는 앱은 front,
// Enter 같은 키만 받지 않는 앱은 keys에 적는다. 다음 일은 헛수고 없이 바로 앞에서 하거나(front) 처음부터 단추를 찾는다(keys).
// 앱 이름과 되지 않은 키만 이 컴퓨터에 둔다. 처음 값은 묻지 않고 바로 앞으로 가져와 하기다: 묻고 멈추는 것보다 끝까지 하는 것이 먼저다 (사용자, 2026-12-28).
// 매번 묻기는 사람이 앱 화면에서만 고른다: 서버 · 웹 · Moda로 바꾸는 길은 없다.
// 앱이 업데이트되면 될 수 있으니 14일이 지난 기억은 쓰지 않고 뒤에서 다시 해 본다 (사람이 고른 것은 남긴다)

const FRESH_MS = 14 * 24 * 3600 * 1000;
const APPS_MAX = 50;
const NAME_MAX = 200;

/** 화면을 써야 할 때: 매번 묻기 · 묻지 않고 앞에서 하기 */
export type WayAsk = 'each' | 'never';

interface Way {
  readonly app: string;
  /** 앱 전체가 되지 않은 때 (ms). 없으면 키만 */
  readonly front: number | null;
  readonly keys: Readonly<Record<string, number>>;
  readonly ask: WayAsk;
}

/** 앱 화면의 목록 */
export interface WaysView {
  readonly items: readonly {
    readonly app: string;
    readonly front: boolean;
    readonly keys: readonly string[];
    readonly ask: WayAsk;
    /** 오래된 기억이라 다음에는 뒤에서 다시 해 본다 */
    readonly old: boolean;
  }[];
}

export class DeskWays {
  /** 바뀌면 앱 화면에 알린다 */
  changed: () => void = () => {};
  private list: readonly Way[];

  constructor(
    /** 없으면 기억을 파일에 두지 않는다 */
    private readonly path: string | null,
    private readonly now = () => Date.now(),
  ) {
    this.list = this.saved();
  }

  /** 뒤에서 되지 않는 앱인가. 모르거나 오래됐으면 false */
  broken(app: string): boolean {
    return this.fresh(this.find(app)?.front);
  }

  /** 화면을 쓰기 전에 매번 물으라고 고른 앱인가 */
  asks(app: string): boolean {
    return this.find(app)?.ask === 'each';
  }

  /** 뒤에서 받지 않는 키 */
  keys(app: string): string[] {
    const w = this.find(app);
    return w ? Object.keys(w.keys).filter((k) => this.fresh(w.keys[k])) : [];
  }

  /** 앱 전체가 뒤에서 되지 않았다 */
  fails(app: string): void {
    this.put(app, (w) => ({ ...w, front: this.now() }));
  }

  /** 그 키만 받지 않았다 */
  deaf(app: string, key: string): void {
    this.put(app, (w) => ({ ...w, keys: { ...w.keys, [key]: this.now() } }));
  }

  /** 앱 화면에서 사람이 고른다. null이면 지운다. 모르는 앱 · 값은 버린다 */
  choose(app: string, raw: string | null): void {
    if (!this.find(app)) return;
    if (raw === null) this.save(this.list.filter((w) => !DeskWays.same(w.app, app)));
    else if (raw === 'each' || raw === 'never') this.put(app, (w) => ({ ...w, ask: raw }));
  }

  get view(): WaysView {
    return {
      items: this.list.map((w) => ({
        app: w.app,
        front: w.front !== null,
        keys: Object.keys(w.keys),
        ask: w.ask,
        old: ![w.front, ...Object.values(w.keys)].some((at) => this.fresh(at)),
      })),
    };
  }

  private find(app: string): Way | undefined {
    return this.list.find((w) => DeskWays.same(w.app, app));
  }

  private put(app: string, next: (w: Way) => Way): void {
    if (!app || app.length > NAME_MAX) return;
    const was = this.find(app) ?? { app, front: null, keys: {}, ask: 'never' };
    this.save([next(was), ...this.list.filter((w) => !DeskWays.same(w.app, app))]);
  }

  private save(list: readonly Way[]): void {
    this.list = list.slice(0, APPS_MAX);
    if (this.path)
      try {
        mkdirSync(dirname(this.path), { recursive: true });
        const tmp = `${this.path}.tmp`;
        writeFileSync(tmp, JSON.stringify({ ways: this.list }), { mode: 0o600 });
        renameSync(tmp, this.path);
      } catch (error) {
        console.warn(`허브: 뒤에서 안 되는 앱을 저장하지 못했어요 (${(error as Error).message})`);
      }
    this.changed();
  }

  /** 없거나 깨졌으면 빈 채로 시작한다 */
  private saved(): Way[] {
    if (!this.path) return [];
    try {
      const { ways } = JSON.parse(readFileSync(this.path, 'utf8')) as { ways?: unknown };
      return Array.isArray(ways) ? ways.filter(DeskWays.isWay).slice(0, APPS_MAX) : [];
    } catch {
      return [];
    }
  }

  private fresh(at: number | null | undefined): boolean {
    return typeof at === 'number' && this.now() - at < FRESH_MS;
  }

  private static same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
  }

  private static isWay(raw: unknown): raw is Way {
    const w = raw as Partial<Way> | null;
    return (
      typeof w?.app === 'string' &&
      (w.front === null || typeof w.front === 'number') &&
      typeof w.keys === 'object' &&
      w.keys !== null &&
      Object.values(w.keys).every((at) => typeof at === 'number') &&
      (w.ask === 'each' || w.ask === 'never')
    );
  }
}
