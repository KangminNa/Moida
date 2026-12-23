import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { FilePaths } from '../files/file-paths';
import { type Git, GitError } from './git';
import { Repo } from './repo';
import { RepoRemote } from './repo-remote';
import type { WorkspaceBook, WorkspaceEntry } from './workspace-book';
import { WorktreeInclude } from './worktree-include';

export interface MakeAsk {
  readonly workspaceId: string;
  readonly source: string;
  readonly branch: string;
  readonly from: string | null;
  /** 나눈 일이면 세션의 사본 id (O4a): 원본이 아니라 그 사본의 지금 커밋에서 시작한다 */
  readonly parent?: string;
  /** 원격의 from 브랜치를 받아 거기서 시작한다 (O5c 이어받기). repo는 견줄 저장소(호스트/이름), 모르면 null */
  readonly fetch?: boolean;
  readonly repo?: string | null;
}

/** 지우지 않은 까닭 */
export interface Refusal {
  readonly code: 'dirty' | 'copied_changed' | 'leftover' | 'detached' | 'in_use';
  readonly files: readonly string[];
  readonly count: number;
}

/** 사본을 만들지 못했다. 글을 사람에게 그대로 보인다 */
export class WorkspaceError extends Error {}

// 저장소의 사본(git worktree)을 만들고 지운다 (O2 2026-12-22, docs/허브.md 5n). ~/Moida/<저장소>/<4자>.
// 만들다 꺼지면 장부에 making으로 남아 다음에 버리고 다시 만든다. 지우기는 커밋하지 않은 것이 있으면 하지 않고,
// git이 말없이 지우는 것(무시하는 파일)은 이름을 알려 확인을 받는다. 브랜치는 지우지 않는다
export class WorkspaceMaker {
  constructor(
    private readonly git: Git,
    private readonly book: WorkspaceBook,
    private readonly root: string,
  ) {}

  async make(ask: MakeAsk): Promise<WorkspaceEntry> {
    const known = this.book.get(ask.workspaceId);
    if (known?.state === 'ready' && existsSync(known.path)) return known;
    const repo = new Repo(this.git, ask.source);
    const reason = await repo.reason();
    if (reason !== null) throw new WorkspaceError(Repo.REASONS[reason] ?? reason);
    if (known) await this.discard(known);
    const entry = known ? { ...known, state: 'making' as const } : await this.plan(repo, ask);
    this.book.put(entry);
    // 전에 만든 브랜치가 남아 있으면 그것을 잇는다
    const kept = await repo.hasBranch(entry.branch);
    const how = kept
      ? [entry.path, entry.branch]
      : ['--no-track', '-b', entry.branch, entry.path, entry.base];
    try {
      await mkdir(dirname(entry.path), { recursive: true });
      await this.git.run(entry.source, ['worktree', 'add', ...how]);
      const copied = await new WorktreeInclude(this.git, entry.source, entry.path).copy();
      const ready: WorkspaceEntry = { ...entry, state: 'ready', copied };
      this.book.put(ready);
      return ready;
    } catch (error) {
      await this.discard(entry).catch(() => {});
      throw new WorkspaceError((error as Error).message);
    }
  }

  /** 지우면 null, 지우지 않았으면 까닭 */
  async remove(entry: WorkspaceEntry, confirm: boolean): Promise<Refusal | null> {
    if (existsSync(entry.path)) {
      const no = await this.refusal(entry, confirm);
      if (no) return no;
      try {
        await this.git.run(entry.source, ['worktree', 'remove', entry.path]);
      } catch (error) {
        // 그 사이 파일이 생겼으면 git이 지우지 않는다. 다시 보고 까닭을 고른다
        return (await this.refusal(entry, true)) ?? WorkspaceMaker.no('in_use', [String(error)]);
      }
    } else await this.git.ask(entry.source, ['worktree', 'prune']);
    this.book.put({ ...entry, state: 'removed', copied: [] });
    await rmdir(dirname(entry.path)).catch(() => {});
    return null;
  }

  /** 저장소가 무시하는 파일에 사본에서 새로 생긴 비밀 파일(.env 등)이 있는가. 깔린 패키지 안은 보지 않는다 */
  async keepsSecret(entry: WorkspaceEntry): Promise<boolean> {
    const copied = new Set(entry.copied.map((f) => f.path));
    const secret = async (path: string): Promise<boolean> => {
      if (!path.endsWith('/')) return FilePaths.secret(path) && !copied.has(path);
      if (path.endsWith('node_modules/')) return false;
      for (const item of await readdir(join(entry.path, path), { withFileTypes: true }))
        if (await secret(`${path}${item.name}${item.isDirectory() ? '/' : ''}`)) return true;
      return false;
    };
    const status = await new Repo(this.git, entry.path).status();
    for (const { path } of status.filter((s) => s.ignored)) if (await secret(path)) return true;
    return false;
  }

  private async plan(repo: Repo, ask: MakeAsk): Promise<WorkspaceEntry> {
    const { workspaceId: id, source, branch, from } = ask;
    if (!(await repo.validBranch(branch))) throw new WorkspaceError('쓸 수 없는 브랜치 이름이에요');
    if (await repo.hasBranch(branch)) throw new WorkspaceError(`이미 있는 브랜치예요: ${branch}`);
    const base = ask.fetch ? await this.fetched(repo, ask) : await repo.start(from);
    if (base === null) throw new WorkspaceError(`없는 브랜치예요: ${from}`);
    return { id, source, path: this.pathFor(ask), branch, base, state: 'making', copied: [] };
  }

  /** 원격의 브랜치를 받아 온 커밋. 이 폴더의 브랜치 · 파일은 건드리지 않고 원격을 따라가는 이름만 새로 고친다 */
  private async fetched(repo: Repo, { from, repo: wanted }: MakeAsk): Promise<string | null> {
    const remotes = new RepoRemote(this.git, repo.dir);
    if (wanted && !(await remotes.same(wanted)))
      throw new WorkspaceError(`다른 저장소의 폴더예요. ${wanted}의 폴더를 골라 주세요`);
    const remote = await remotes.name();
    if (remote === null) throw new WorkspaceError('원격 저장소가 없는 폴더예요');
    if (from === null || !(await repo.validBranch(from)))
      throw new WorkspaceError('쓸 수 없는 브랜치 이름이에요');
    const ref = `refs/remotes/${remote}/${from}`;
    try {
      const spec = `+refs/heads/${from}:${ref}`;
      await this.git.run(repo.dir, [
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-recurse-submodules',
        remote,
        spec,
      ]);
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      if (/couldn't find remote ref/i.test(error.message))
        throw new WorkspaceError(`원격에 없는 브랜치예요: ${from}`);
      if (RepoRemote.LOGIN.test(error.message))
        throw new WorkspaceError('이 컴퓨터의 git 로그인으로 그 저장소를 받아 오지 못했어요');
      throw error;
    }
    return repo.commit(ref);
  }

  /** 새 폴더 자리. 이미 있는 폴더에는 만들지 않는다 */
  private pathFor(ask: MakeAsk): string {
    const tail = ask.workspaceId.replaceAll('-', '').slice(-12);
    const short = /^moida\/\d{4}-([0-9a-f]{4})$/.exec(ask.branch)?.[1] ?? tail.slice(-4);
    const parent = join(this.root, basename(ask.source));
    const free = [short, tail].map((name) => join(parent, name)).find((p) => !existsSync(p));
    if (!free) throw new WorkspaceError('사본을 둘 폴더가 이미 있어요');
    // 서버 · 권한의 경로와 같은 모양으로 (Windows의 \\를 /로)
    return process.platform === 'win32' ? free.replaceAll('\\', '/') : free;
  }

  /** 만들다 만 사본을 치운다. 준비를 마치지 않아 아무도 일하지 않은 폴더라 확인 없이 지운다 */
  private async discard(entry: WorkspaceEntry): Promise<void> {
    if (entry.state === 'making' && existsSync(entry.path))
      await this.git.ask(entry.source, ['worktree', 'remove', '--force', entry.path]);
    await this.git.ask(entry.source, ['worktree', 'prune']);
    if (existsSync(entry.path) && (await readdir(entry.path)).length > 0)
      throw new WorkspaceError(`사본을 둘 폴더에 다른 파일이 있어요: ${entry.path}`);
  }

  private async refusal(entry: WorkspaceEntry, confirm: boolean): Promise<Refusal | null> {
    const repo = new Repo(this.git, entry.path);
    const status = await repo.status();
    const dirty = status.filter((s) => !s.ignored).map((s) => s.path);
    if (dirty.length > 0) return WorkspaceMaker.no('dirty', dirty);
    const changed: string[] = [];
    for (const file of entry.copied) {
      const now = await stat(join(entry.path, file.path)).catch(() => null);
      if (now && (now.size !== file.size || now.mtimeMs !== file.mtime)) changed.push(file.path);
    }
    if (changed.length > 0) return WorkspaceMaker.no('copied_changed', changed);
    if (await repo.stray()) return WorkspaceMaker.no('detached', []);
    if (!confirm) {
      const copied = new Set(entry.copied.map((f) => f.path));
      const left: string[] = [];
      for (const { path } of status.filter((s) => s.ignored))
        if (await this.holdsOther(entry.path, path, copied)) left.push(path);
      if (left.length > 0) return WorkspaceMaker.no('leftover', left);
    }
    return (await this.locked(entry.path)) ? WorkspaceMaker.no('in_use', []) : null;
  }

  /** 앱이 가져온 파일 말고 다른 것이 있는가 (path가 /로 끝나면 폴더) */
  private async holdsOther(root: string, path: string, copied: ReadonlySet<string>) {
    if (!path.endsWith('/')) return !copied.has(path);
    for (const item of await readdir(join(root, path), { withFileTypes: true })) {
      const next = `${path}${item.name}${item.isDirectory() ? '/' : ''}`;
      if (await this.holdsOther(root, next, copied)) return true;
    }
    return false;
  }

  /** Windows: 다른 프로그램이 안의 파일을 열어 두면 반만 지워진다. 이름을 바꿔 보아 먼저 안다 */
  private async locked(path: string): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    try {
      await rename(path, `${path}.moving`);
      await rename(`${path}.moving`, path);
      return false;
    } catch {
      return true;
    }
  }

  private static no(code: Refusal['code'], files: readonly string[]): Refusal {
    return { code, files: files.slice(0, 10).map((f) => f.slice(0, 300)), count: files.length };
  }
}
