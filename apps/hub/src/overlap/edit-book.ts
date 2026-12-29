import { dirname } from 'node:path';
import type { FilePlace, FilePlaces } from './file-places';

/** 서버에 알리는 고친 파일 하나 (direct.state의 edits) */
export interface Edit extends FilePlace {
  /** 마지막으로 고친 때 */
  readonly at: string;
}

interface Noted extends FilePlace {
  at: number;
  /** 이 컴퓨터의 폴더. 모으지 않을 폴더인지 볼 때만 쓴다 */
  readonly dir: string;
}

// 세션마다 최근 30분에 고친 파일 (docs/허브.md 5p-6). 이 앱의 메모리에만 있고, 때가 지나면 스스로 지우고 알린다
export class EditBook {
  static readonly KEEP_MS = 30 * 60_000;
  /** 서버에 알리는 수 (HubDirectInput.EDITS_MAX) */
  static readonly MAX = 20;
  /** 같은 파일을 또 고친 것은 이만큼 지나야 알린다 */
  static readonly STEP_MS = 60_000;
  private readonly books = new Map<string, Map<string, Noted>>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly places: Pick<FilePlaces, 'file'>,
    private readonly changed: () => void,
  ) {}

  /** 방금 고친 파일들 (전체 경로). 저장소의 자리를 찾는 동안 닫힌 세션이면 버린다 */
  async add(key: string, paths: readonly string[]): Promise<void> {
    const at = Date.now();
    const book = this.books.get(key) ?? new Map<string, Noted>();
    this.books.set(key, book);
    const found = await Promise.all(
      paths.map(async (path) => {
        const place = await this.places.file(path);
        return place && { ...place, dir: dirname(path), at };
      }),
    );
    if (this.books.get(key) !== book) return;
    this.note(
      book,
      found.filter((f) => f !== null),
    );
  }

  /** 바뀐 파일을 통째로 안 것 (사본의 git). 앞의 것은 버린다 */
  put(key: string, dir: string, edits: readonly (FilePlace & { at: number })[]): void {
    const before = this.books.get(key);
    const book = new Map<string, Noted>();
    this.books.set(key, book);
    for (const e of edits) book.set(EditBook.key(e), { ...e, dir });
    const gone = [...(before?.keys() ?? [])].some((k) => !book.has(k));
    const moved = [...book].some(([k, e]) => e.at - (before?.get(k)?.at ?? 0) >= EditBook.STEP_MS);
    if (gone || moved) this.show();
  }

  drop(key: string): void {
    const had = this.books.get(key)?.size;
    this.books.delete(key);
    if (had) this.show();
  }

  /** 최근 것부터. 모으지 않을 폴더의 파일은 뺀다 */
  of(key: string, skips: (dir: string) => boolean): Edit[] {
    const since = Date.now() - EditBook.KEEP_MS;
    return [...(this.books.get(key)?.values() ?? [])]
      .filter((e) => e.at > since && !skips(e.dir))
      .sort((a, b) => b.at - a.at)
      .slice(0, EditBook.MAX)
      .map(({ repo, tree, path, at }) => ({ repo, tree, path, at: new Date(at).toISOString() }));
  }

  private note(book: Map<string, Noted>, found: readonly Noted[]): void {
    let news = false;
    for (const e of found) {
      const key = EditBook.key(e);
      const old = book.get(key);
      if (old && e.at - old.at < EditBook.STEP_MS) continue;
      book.set(key, e);
      news = true;
    }
    if (news) this.show();
  }

  private show(): void {
    this.changed();
    this.plan();
  }

  /** 가장 먼저 지나는 것에 맞춰 한 번 깬다 */
  private plan(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const all = [...this.books.values()].flatMap((b) => [...b.values()].map((e) => e.at));
    if (all.length === 0) return;
    const wait = Math.max(0, Math.min(...all) + EditBook.KEEP_MS - Date.now()) + 1;
    this.timer = setTimeout(() => this.sweep(), wait);
    this.timer.unref?.();
  }

  private sweep(): void {
    const since = Date.now() - EditBook.KEEP_MS;
    for (const [key, book] of [...this.books]) {
      for (const [k, e] of [...book]) if (e.at <= since) book.delete(k);
      if (book.size === 0) this.books.delete(key);
    }
    this.show();
  }

  private static key(e: FilePlace): string {
    return `${e.tree}\0${e.path}`;
  }
}
