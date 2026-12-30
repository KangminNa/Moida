import { existsSync } from 'node:fs';
import { FilePaths } from '../files/file-paths';
import { type Git, GitError } from './git';
import { embedded } from './git-dir';
import { Repo } from './repo';
import type { WorkspaceBook, WorkspaceEntry } from './workspace-book';
import { WorkspaceError, type WorkspaceMaker } from './workspace-maker';

/** 합치기의 결과 (workspace.state의 merge). left: 합치지 않고 남아 있음 · passed: 고르지 않아 치움 (O4b) */
export interface Gathered {
  readonly state: 'merged' | 'conflict' | 'none' | 'left' | 'failed' | 'passed';
  /** 충돌한 파일 (20개까지) */
  readonly files: readonly string[];
}

/** 합치기 한 번의 답. removed면 사본 폴더를 치웠다 (브랜치는 남는다) */
export interface GatherAnswer {
  readonly merge: Gathered;
  readonly removed: boolean;
  readonly error: string | null;
}

// 나눈 일 모으기 (O4a 2026-12-23, docs/허브.md 5s). 세션의 사본(S)에서 나눈 사본(A)의 브랜치를 S에 합친다.
// 정해 둔 git 명령만 부르고 AI는 끼지 않는다. 충돌하면 합치기를 되돌려 두 사본을 그대로 두고 파일 이름만 알린다: 푸는 것은 Moda.
// 커밋하지 않은 것은 앱이 커밋하되 비밀 파일(.env 등)은 커밋하지 않고, 그런 것이 남았으면 사본도 남긴다.
// 부르는 쪽(Workspaces)이 한 번에 하나씩 차례로 부른다. 합치다 꺼지면 장부의 merging을 보고 되돌린 뒤 다시 한다
export class Gather {
  private static readonly FILES = 20;
  private static readonly WHO =
    /tell me who you are|empty ident|unable to auto-detect email|auto-detection is disabled/i;
  /** 이 컴퓨터의 git에 이름이 없을 때 앱이 남기는 커밋의 이름 */
  private static readonly MOIDA = ['-c', 'user.name=Moida', '-c', 'user.email=moida@localhost'];

  constructor(
    private readonly git: Git,
    private readonly book: WorkspaceBook,
    private readonly maker: Pick<WorkspaceMaker, 'remove' | 'keepsSecret'>,
  ) {}

  /** 나누기 전의 S를 커밋해 둔다: 나눈 사본은 여기서 시작한다. 시작할 브랜치를 준다 */
  async before(parentId: string): Promise<string> {
    const main = await this.open(parentId);
    await this.recover(main);
    await this.save(main, '나누기 전');
    return main.branch;
  }

  /** 합친다. check면 새로 합치지 않고 지금 어디까지 됐는지만 본다 (실패한 일 · Moda가 직접 합친 일) */
  async merge(partId: string, parentId: string, check: boolean): Promise<GatherAnswer> {
    const part = this.book.get(partId);
    if (!part) return Gather.failed('이 앱의 기록에 없는 사본이에요');
    if (part.state === 'removed')
      return { merge: part.gathered ?? { state: 'left', files: [] }, removed: true, error: null };
    try {
      const main = await this.open(parentId);
      await this.open(partId);
      await this.recover(main);
      const before = await this.standing(part, main);
      const merge = before ?? (check ? this.kept(part) : await this.join(part, main));
      this.book.put({ ...part, gathered: merge });
      return { merge, removed: await this.tidy(part.id, merge), error: null };
    } catch (error) {
      return Gather.failed((error as Error).message);
    }
  }

  /**
   * 고르지 않은 후보의 사본을 치운다 (O4b, docs/허브.md 5t). 남은 변경을 그 브랜치에 커밋한 뒤 폴더만 지운다.
   * 비밀 파일이 남았거나 앱이 가져온 파일이 바뀌었으면 지우지 않고 left로 알린다
   */
  async close(partId: string): Promise<GatherAnswer> {
    const part = this.book.get(partId);
    if (!part) return Gather.failed('이 앱의 기록에 없는 사본이에요');
    if (part.state === 'removed')
      return { merge: { state: 'passed', files: [] }, removed: true, error: null };
    try {
      await this.open(partId);
      await this.save(part, '고르지 않은 일의 남은 변경');
      const no = await this.maker.remove(part, !(await this.maker.keepsSecret(part)));
      const merge: Gathered = no
        ? { state: 'left', files: no.files.slice(0, Gather.FILES) }
        : { state: 'passed', files: [] };
      return { merge, removed: no === null, error: null };
    } catch (error) {
      return Gather.failed((error as Error).message);
    }
  }

  /**
   * 테스트 전에 남은 변경을 커밋하고 그 커밋을 준다 (O4c, docs/허브.md 5u).
   * 커밋하지 않는 비밀 파일이 바뀌어 있으면 커밋만으로 다시 만들 수 없는 상태라 돌리지 않는다
   */
  async freeze(id: string, message: string): Promise<{ entry: WorkspaceEntry; commit: string }> {
    const entry = await this.open(id);
    await this.recover(entry);
    const secret = (await this.status(entry)).filter((path) => FilePaths.secret(path));
    if (secret.length > 0)
      throw new WorkspaceError(
        `커밋하지 않은 비밀 파일이 있어요: ${secret.slice(0, 5).join(', ')}`,
      );
    await this.save(entry, message);
    return { entry, commit: (await this.git.run(entry.path, ['rev-parse', 'HEAD'])).trim() };
  }

  /** 이미 합쳐졌거나 바뀐 것이 없으면 그 결과, 아직이면 null */
  private async standing(part: WorkspaceEntry, main: WorkspaceEntry): Promise<Gathered | null> {
    const changed = await this.pending(part);
    const missing = await this.count(main.path, `HEAD..${Gather.ref(part)}`);
    if (changed.length > 0 || missing > 0) return null;
    const own = await this.count(part.path, `${part.base}..${Gather.ref(part)}`);
    return { state: own > 0 ? 'merged' : 'none', files: [] };
  }

  private async join(part: WorkspaceEntry, main: WorkspaceEntry): Promise<Gathered> {
    await this.save(part, '나눈 일의 남은 변경');
    await this.save(main, '합치기 전');
    if ((await this.count(main.path, `HEAD..${Gather.ref(part)}`)) === 0)
      return { state: 'none', files: [] };
    this.book.put({ ...main, merging: part.id });
    try {
      const said = `나눈 일 합치기: ${part.branch}`;
      await this.commit(main.path, ['merge', '--no-ff', '--quiet', '-m', said, Gather.ref(part)]);
      return { state: 'merged', files: [] };
    } catch (error) {
      const files = await this.unmerged(main.path);
      await this.abort(main);
      if (files.length === 0) throw error;
      return { state: 'conflict', files: files.slice(0, Gather.FILES) };
    } finally {
      this.book.put({ ...main, merging: null });
    }
  }

  /** 커밋하지 않은 것을 커밋한다. 비밀 파일은 두고, 저장소가 무시하는 것은 보지 않는다 */
  private async save(entry: WorkspaceEntry, message: string): Promise<void> {
    const changed = await this.pending(entry);
    if (changed.length === 0) return;
    if ((await this.unmerged(entry.path)).length > 0)
      throw new WorkspaceError(`합치다 만 것이 있어요: ${entry.branch}`);
    const inner = changed.find((path) => embedded(entry.path, path));
    if (inner)
      throw new WorkspaceError(`안에 따로 든 저장소는 담지 않아요. 직접 커밋해 주세요: ${inner}`);
    const paths = changed.join('\0');
    const from = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    await this.git.run(entry.path, ['--literal-pathspecs', 'add', '--all', ...from], paths);
    await this.commit(
      entry.path,
      ['--literal-pathspecs', 'commit', '--quiet', '--only', '-m', message, ...from],
      paths,
    );
  }

  private async commit(cwd: string, args: readonly string[], input?: string): Promise<void> {
    try {
      await this.git.run(cwd, args, input);
    } catch (error) {
      if (!(error instanceof GitError) || !Gather.WHO.test(error.message)) throw error;
      await this.git.run(cwd, [...Gather.MOIDA, ...args], input);
    }
  }

  /** 다 합친 사본의 폴더를 치운다 (브랜치는 남는다). 남은 것이 하나라도 있으면 그대로 둔다 */
  private async tidy(partId: string, merge: Gathered): Promise<boolean> {
    if (merge.state !== 'merged' && merge.state !== 'none') return false;
    const part = this.book.get(partId);
    return part !== null && (await this.maker.remove(part, false)) === null;
  }

  /** 합치다 앱이 꺼졌으면 되돌린다. Moda나 사람이 합치던 것이면 건드리지 않는다 */
  private async recover(main: WorkspaceEntry): Promise<void> {
    const going = await this.git.ask(main.path, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']);
    if (going && !main.merging) throw new WorkspaceError(`합치다 만 것이 있어요: ${main.branch}`);
    if (going) await this.abort(main);
    if (main.merging) this.book.put({ ...main, merging: null });
  }

  private async abort(main: WorkspaceEntry): Promise<void> {
    await this.git.ask(main.path, ['merge', '--abort']);
  }

  private async pending(entry: WorkspaceEntry): Promise<string[]> {
    return (await this.status(entry)).filter((path) => !FilePaths.secret(path));
  }

  private async status(entry: WorkspaceEntry): Promise<string[]> {
    const out = await this.git.run(entry.path, [
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '--untracked-files=all',
    ]);
    const paths = out.split('\0').filter((line) => line !== '');
    return paths.map((line) => line.slice(3));
  }

  private async unmerged(cwd: string): Promise<string[]> {
    const out = await this.git.ask(cwd, ['diff', '--name-only', '--diff-filter=U', '-z']);
    return (out ?? '').split('\0').filter((path) => path !== '');
  }

  private async count(cwd: string, range: string): Promise<number> {
    return Number(await this.git.run(cwd, ['rev-list', '--count', range]));
  }

  private kept(part: WorkspaceEntry): Gathered {
    const last = part.gathered;
    return last?.state === 'conflict' ? last : { state: 'left', files: [] };
  }

  /** 준비된 사본. 그 사본의 브랜치에 있어야 한다 */
  private async open(id: string): Promise<WorkspaceEntry> {
    const entry = this.book.get(id);
    if (entry?.state !== 'ready' || !existsSync(entry.path))
      throw new WorkspaceError('사본 폴더가 없어요');
    if ((await new Repo(this.git, entry.path).branch()) !== entry.branch)
      throw new WorkspaceError(`다른 브랜치로 옮긴 사본이에요: ${entry.branch}`);
    return entry;
  }

  private static ref(entry: WorkspaceEntry): string {
    return `refs/heads/${entry.branch}`;
  }

  private static failed(error: string): GatherAnswer {
    return { merge: { state: 'failed', files: [] }, removed: false, error: error.slice(0, 500) };
  }
}
