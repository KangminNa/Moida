import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { LiveLine } from '../ask/live-line';
import type { CopyFolder } from '../permits';
import { type Edit, EditBook } from './edit-book';
import { FilePlaces } from './file-places';

/** 서버에 알리는 Moda의 코드 작업 하나 (direct.state의 works). 어느 대화의 일인지는 서버가 일 번호로 안다 */
export interface ModaWork {
  readonly id: string;
  readonly state: 'work' | 'done';
  readonly edits: readonly Edit[];
}

/** 사본에서 바뀐 파일. 볼 수 없으면 null */
export type CopyChanges = (
  dir: string,
) => Promise<readonly { readonly path: string; readonly kind: string }[] | null>;

export interface ModaWorksParts {
  readonly places: FilePlaces;
  readonly book: EditBook;
  readonly copies: () => readonly CopyFolder[];
  readonly changes: CopyChanges;
  readonly changed: () => void;
}

interface Work {
  readonly id: string;
  chatId: string | null;
  dir: string | null;
  /** 사본이면 원본 폴더 */
  source: string | null;
  prefix: string;
  state: ModaWork['state'];
  lookedAt: number;
  looking: boolean;
  again: boolean;
}

// 앱 안의 Moda가 고친 파일 (docs/허브.md 5p-6). 러너의 live 줄로 안다.
// 저장소의 사본에서 하는 일은 그 사본에서 바뀐 것이 모두 그 일의 것이라 git으로 본다 (명령으로 고친 파일도 잡힌다).
// 사람의 폴더에서 바로 하는 일은 AI의 편집 도구가 고친 파일만 본다: 사람이 고치던 것을 Moda의 것으로 세지 않게
export class ModaWorks {
  static readonly LOOK_MS = 20_000;
  static readonly MAX = 30;
  private readonly works = new Map<string, Work>();

  constructor(private readonly parts: ModaWorksParts) {}

  heard(line: LiveLine): void {
    if (line.state === 'ready') return;
    const work = this.workOf(line);
    const state = line.state === 'work' ? 'work' : 'done';
    const turned = work.state !== state;
    work.state = state;
    if (work.source !== null) void this.look(work, state === 'done');
    else if (line.files.length > 0) void this.parts.book.add(ModaWorks.key(work.id), line.files);
    if (turned) this.parts.changed();
  }

  /** 러너가 꺼졌다: 하던 일도 더는 고치지 않는다 */
  halt(): void {
    for (const work of this.works.values()) work.state = 'done';
    this.parts.changed();
  }

  /** 로그아웃 */
  clear(): void {
    const ids = [...this.works.keys()];
    this.works.clear();
    for (const id of ids) this.parts.book.drop(ModaWorks.key(id));
  }

  /** 고친 파일이 있는 일만 */
  shared(skips: (dir: string | null) => boolean): ModaWork[] {
    return [...this.works.values()]
      .filter((w) => !skips(w.source ?? w.dir))
      .map((w) => ({
        id: w.id,
        state: w.state,
        edits: this.parts.book.of(ModaWorks.key(w.id), (dir) => w.source === null && skips(dir)),
      }))
      .filter((w) => w.edits.length > 0)
      .slice(-ModaWorks.MAX);
  }

  /** 저장소 안의 경로를 그 대화가 일하는 폴더에서의 경로로 (바뀐 파일 목록과 같은 모양). 폴더 밖이면 그대로 */
  within(chatId: string, path: string): string {
    const prefix = [...this.works.values()].findLast((w) => w.chatId === chatId)?.prefix ?? '';
    return path.startsWith(prefix) ? path.slice(prefix.length) : path;
  }

  private workOf(line: LiveLine): Work {
    const old = this.works.get(line.taskId);
    if (old) return old;
    const work: Work = {
      id: line.taskId,
      chatId: line.chatId,
      dir: line.dir,
      source: this.parts.copies().find((c) => c.path === line.dir)?.source ?? null,
      prefix: '',
      state: 'work',
      lookedAt: 0,
      looking: false,
      again: false,
    };
    this.works.set(work.id, work);
    this.trim();
    if (line.dir)
      void this.parts.places.folder(line.dir).then((at) => {
        work.prefix = at?.prefix ?? '';
      });
    return work;
  }

  /** 끝난 일 가운데 고친 파일이 없는 것부터 오래된 차례로 버린다 */
  private trim(): void {
    for (const work of [...this.works.values()]) {
      if (this.works.size <= ModaWorks.MAX) return;
      const key = ModaWorks.key(work.id);
      if (work.state === 'work' || this.parts.book.of(key, () => false).length > 0) continue;
      this.works.delete(work.id);
      this.parts.book.drop(key);
    }
  }

  /** 사본에서 바뀐 것을 다시 본다. 일하는 동안은 20초에 한 번, 끝나면 바로 */
  private async look(work: Work, now: boolean): Promise<void> {
    if (work.looking) {
      work.again ||= now;
      return;
    }
    if (!now && Date.now() - work.lookedAt < ModaWorks.LOOK_MS) return;
    work.looking = true;
    work.lookedAt = Date.now();
    const edits = await this.editsOf(work).catch(() => null);
    work.looking = false;
    if (edits && this.works.get(work.id) === work)
      this.parts.book.put(ModaWorks.key(work.id), work.source ?? '', edits);
    if (!work.again) return;
    work.again = false;
    await this.look(work, true);
  }

  private async editsOf(work: Work) {
    const dir = work.dir as string;
    const [at, files] = await Promise.all([this.parts.places.folder(dir), this.parts.changes(dir)]);
    if (!at || !files) return null;
    const since = Date.now() - EditBook.KEEP_MS;
    const seen = await Promise.all(
      files.map(async ({ path, kind }) => {
        const place = kind === 'deleted' ? null : FilePlaces.within(at, path);
        const when = place && (await stat(join(dir, path)).catch(() => null))?.mtimeMs;
        return place && when && when > since ? { ...place, at: when } : null;
      }),
    );
    return seen.filter((e) => e !== null);
  }

  private static key(id: string): string {
    return `moda:${id}`;
  }
}
