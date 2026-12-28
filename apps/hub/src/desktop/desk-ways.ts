import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// 뒤에서 되지 않는 앱 기억하기 (2026-12-28, docs/허브.md 5i-4장). 창이 검게만 찍히거나 어느 자리도 눌리지 않는 앱은 front,
// Enter 같은 키만 받지 않는 앱은 keys에 적는다. 다음 일은 헛수고 없이 바로 앞에서 하거나(front) 처음부터 단추를 찾는다(keys).
// 앱 이름과 되지 않은 키만 이 컴퓨터에 둔다. 안에서만 쓰고 화면에 보이거나 고르게 하지 않는다: 사람은 어느 앱이 그런지 몰라도 된다 (사용자, 2026-12-28).
// 앱이 업데이트되면 될 수 있으니 14일이 지난 기억은 쓰지 않고 뒤에서 다시 해 본다

const FRESH_MS = 14 * 24 * 3600 * 1000;
const APPS_MAX = 50;
const NAME_MAX = 200;

interface Way {
  readonly app: string;
  /** 앱 전체가 되지 않은 때 (ms). 없으면 키만 */
  readonly front: number | null;
  readonly keys: Readonly<Record<string, number>>;
}

export class DeskWays {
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

  private find(app: string): Way | undefined {
    return this.list.find((w) => DeskWays.same(w.app, app));
  }

  private put(app: string, next: (w: Way) => Way): void {
    if (!app || app.length > NAME_MAX) return;
    const was = this.find(app) ?? { app, front: null, keys: {} };
    this.save([next(was), ...this.list.filter((w) => !DeskWays.same(w.app, app))]);
  }

  private save(list: readonly Way[]): void {
    this.list = list.slice(0, APPS_MAX);
    if (!this.path) return;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify({ ways: this.list }), { mode: 0o600 });
      renameSync(tmp, this.path);
    } catch (error) {
      console.warn(`허브: 뒤에서 안 되는 앱을 저장하지 못했어요 (${(error as Error).message})`);
    }
  }

  /** 없거나 깨졌으면 빈 채로 시작한다 */
  private saved(): Way[] {
    if (!this.path) return [];
    try {
      const { ways } = JSON.parse(readFileSync(this.path, 'utf8')) as { ways?: unknown };
      return Array.isArray(ways)
        ? ways
            .filter(DeskWays.isWay)
            .slice(0, APPS_MAX)
            .map(({ app, front, keys }) => ({ app, front, keys }))
        : [];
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
      Object.values(w.keys).every((at) => typeof at === 'number')
    );
  }
}
