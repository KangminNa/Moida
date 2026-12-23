import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Git, GitError } from './git';
import { RepoRemote, type RepoShip } from './repo-remote';

/** repo.state의 칸 (서버 RepoState) */
export interface RepoLook {
  readonly git: boolean;
  /** 사본을 만들 수 없는 까닭 */
  readonly reason: string | null;
  readonly branch: string | null;
  readonly branches: readonly string[];
  readonly changed: number;
  /** 시작한 커밋 뒤에 쌓인 커밋 (사본을 볼 때만) */
  readonly ahead: number;
  /** 지금 커밋 (O4c: 테스트한 뒤 바뀌었는지) */
  readonly head?: string | null;
  /** 물은 저장소와 같은가 (O5c) */
  readonly same?: boolean;
  /** 원격에 얼마나 올라가 있는가 (O5c) */
  readonly ship?: RepoShip;
}

/** repo.look이 묻는 것 */
export interface RepoAsk {
  readonly base: string | null;
  readonly repo?: string;
  readonly brief?: boolean;
  readonly ship?: { readonly branch: string | null };
}

/** git status의 한 줄. ignored면 저장소가 무시하는 것 (끝이 /면 폴더) */
interface StatusLine {
  readonly path: string;
  readonly ignored: boolean;
}

/** 저장소 하나를 읽는다 (바꾸지 않는다) */
export class Repo {
  static readonly REASONS: Readonly<Record<string, string>> = {
    no_git: '이 컴퓨터에 git이 없어요',
    no_folder: '없는 폴더예요',
    not_a_repo: 'git 저장소가 아니에요',
    subfolder: '저장소의 맨 위 폴더에서만 사본을 만들어요',
    empty: '커밋이 하나도 없는 저장소예요',
    submodules: '서브모듈이 있는 저장소는 원본에서만 일해요',
  };
  static readonly NONE: RepoLook = {
    git: false,
    reason: null,
    branch: null,
    branches: [],
    changed: 0,
    ahead: 0,
  };
  private static readonly HEADS = 'refs/heads/';
  private static readonly REMOTES = 'refs/remotes/';

  constructor(
    private readonly git: Git,
    readonly dir: string,
  ) {}

  async look(base: string | null): Promise<RepoLook> {
    const reason = await this.reason();
    if (reason !== null && reason !== 'submodules')
      return { ...Repo.NONE, git: reason === 'subfolder' || reason === 'empty', reason };
    const [branch, branches, status, ahead, head] = await Promise.all([
      this.branch(),
      this.branches(),
      this.status(),
      base === null ? null : this.git.ask(this.dir, ['rev-list', '--count', `${base}..HEAD`]),
      this.commit('HEAD'),
    ]);
    const changed = status.filter((s) => !s.ignored).length;
    return { git: true, reason, branch, branches, changed, ahead: Number(ahead ?? 0), head };
  }

  /** 그 저장소인지와 원격에 올라간 만큼까지 (O5c). brief면 그 저장소인지만 빨리 본다 */
  async lookFor(ask: RepoAsk): Promise<RepoLook> {
    const remotes = new RepoRemote(this.git, this.dir);
    const look = ask.brief
      ? { ...Repo.NONE, reason: await this.reason() }
      : await this.look(ask.base);
    if (look.reason !== null && look.reason !== 'submodules') return look;
    return {
      ...look,
      ...(ask.repo ? { same: await remotes.same(ask.repo) } : {}),
      ...(ask.ship ? { ship: await remotes.ship(ask.ship.branch) } : {}),
    };
  }

  /** 사본을 만들 수 없는 까닭. 만들 수 있으면 null */
  async reason(): Promise<string | null> {
    if (!statSync(this.dir, { throwIfNoEntry: false })?.isDirectory()) return 'no_folder';
    let top: string | null;
    try {
      top = await this.git.ask(this.dir, ['rev-parse', '--show-toplevel']);
    } catch (error) {
      if (error instanceof GitError) return 'no_git';
      throw error;
    }
    if (!top) return 'not_a_repo';
    if (realpathSync.native(top) !== realpathSync.native(this.dir)) return 'subfolder';
    if ((await this.commit('HEAD')) === null) return 'empty';
    return existsSync(join(this.dir, '.gitmodules')) ? 'submodules' : null;
  }

  commit(ref: string): Promise<string | null> {
    return this.git.ask(this.dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  }

  /** 지금 브랜치. 브랜치가 아니면 null */
  async branch(): Promise<string | null> {
    return (await this.git.ask(this.dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'])) || null;
  }

  /** 시작할 커밋: 이름이 없으면 지금 커밋, 있으면 그 브랜치 (원격 브랜치는 origin/main처럼) */
  async start(from: string | null): Promise<string | null> {
    if (from === null) return this.commit('HEAD');
    return (await this.commit(Repo.HEADS + from)) ?? this.commit(Repo.REMOTES + from);
  }

  async hasBranch(name: string): Promise<boolean> {
    return (await this.commit(Repo.HEADS + name)) !== null;
  }

  async validBranch(name: string): Promise<boolean> {
    if (name.startsWith('-')) return false;
    return (await this.git.ask(this.dir, ['check-ref-format', '--branch', name])) === name;
  }

  /** 바뀐 것 · 무시하는 것 */
  async status(): Promise<readonly StatusLine[]> {
    const out = await this.git.run(this.dir, [
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '--untracked-files=normal',
      '--ignored=traditional',
    ]);
    return out
      .split('\0')
      .filter((line) => line !== '')
      .map((line) => ({ path: line.slice(3), ignored: line.startsWith('!!') }));
  }

  /** 지금 커밋이 어느 브랜치 · 태그에도 없는가 (브랜치 없이 쌓은 커밋) */
  async stray(): Promise<boolean> {
    if ((await this.branch()) !== null) return false;
    const refs = ['refs/heads', 'refs/remotes', 'refs/tags'];
    return !(await this.git.ask(this.dir, [
      'for-each-ref',
      '--count=1',
      '--contains=HEAD',
      ...refs,
    ]));
  }

  /** 최근에 커밋한 차례로 */
  private async branches(): Promise<string[]> {
    const out = await this.git.ask(this.dir, [
      'for-each-ref',
      '--sort=-committerdate',
      '--count=200',
      '--format=%(refname)',
      Repo.HEADS,
      Repo.REMOTES,
    ]);
    return (out ?? '')
      .split('\n')
      .filter((ref) => ref !== '' && !ref.endsWith('/HEAD') && ref.length <= 250)
      .map((ref) => ref.replace(/^refs\/(heads|remotes)\//, ''));
  }
}
