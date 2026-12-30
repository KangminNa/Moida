import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { COMMON } from '../workspace/git-dir';

// 격리 안의 명령에 여는 폴더 (docs/허브.md 8f-2장). 쓰기는 저장소 하나, 읽기는 권한 준 폴더까지.
// 다음에 사람이나 도구가 그대로 따르는 파일(훅 · git 설정 · AI 도구의 설정)은 저장소 안이어도 쓰지 못한다

/** 저장소 맨 위에서 막는 것. 폴더와 파일 */
export const GUARD_DIRS = [
  '.husky',
  '.githooks',
  '.claude',
  '.codex',
  '.cursor',
  '.vscode',
  '.idea',
] as const;
export const GUARD_FILES = ['.mcp.json', '.envrc', '.gitmodules'] as const;
/** git 폴더 안에서 막는 것: 부르는 프로그램이 적히는 곳 */
const GIT_GUARD = ['hooks', 'config', 'config.worktree', 'modules', 'info', COMMON];
/** 걷지 않는 폴더: 남의 코드이거나 만들어진 것 */
const SKIP = new Set([
  'node_modules',
  'target',
  'dist',
  'build',
  '.next',
  '.venv',
  'venv',
  'vendor',
]);
const WALK_MAX = 4000;
const WALK_DEPTH = 5;

/** 이 안의 폴더인가 (같으면 안) */
export function within(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);
}

export class FencePlace {
  private constructor(
    /** 쓸 수 있는 폴더 */
    readonly root: string,
    /** 읽기만 하는 폴더 (권한 준 폴더가 root보다 넓을 때) */
    readonly reads: readonly string[],
    /** 저장소의 git 폴더. 열 수 없으면 null */
    readonly gitDir: string | null,
    /** 저장소인데 git 폴더를 열 수 없다 (맨 위가 권한 밖 · 알 수 없는 모양) */
    readonly closed: boolean,
    /** closed 가운데 맨 위가 권한 안인데 모양이 이상한 것: 격리 안의 코드가 바꿔 놓았을 수 있다 */
    readonly odd: boolean,
    private readonly own: string | null,
  ) {}

  /** cwd는 링크를 푼 실제 경로. 열 만한 폴더가 없으면(집 폴더 전체) null */
  static of(
    cwd: string,
    allows: (folder: string) => boolean,
    home: string = FencePlace.home(),
  ): FencePlace | null {
    let grant = cwd;
    for (let up = dirname(grant); up !== grant && allows(up); up = dirname(up)) grant = up;
    const top = FencePlace.top(cwd);
    const inside = top !== null && within(top, grant);
    let root = inside ? top : grant;
    // 권한이 집 폴더 전체면 그 폴더 하나만
    if (within(home, root)) root = cwd;
    if (within(home, root)) return null;
    const reads = within(home, grant) || grant === root ? [] : [grant];
    const git = inside && root === top ? FencePlace.git(top) : null;
    const closed = top !== null && !git;
    const [common, own] = [git?.common ?? null, git?.own ?? null];
    return new FencePlace(root, reads, common, closed, closed && inside, own);
  }

  /** 쓸 수 있는 곳 */
  get writes(): readonly string[] {
    return this.gitDir && !within(this.gitDir, this.root) ? [this.root, this.gitDir] : [this.root];
  }

  /** root 안이어도 쓰지 못하는 곳. 아직 없는 것도 */
  get guards(): readonly string[] {
    const out = [...GUARD_DIRS, ...GUARD_FILES].map((name) => join(this.root, name));
    if (this.gitDir) out.push(...GIT_GUARD.map((name) => join(this.gitDir as string, name)));
    if (this.gitDir && this.own && this.own !== this.gitDir) {
      // 사본(worktree): 원본 저장소와 다른 사본의 자리는 건드리지 못한다
      out.push(
        join(this.root, '.git'),
        join(this.own, 'config.worktree'),
        join(this.own, 'gitdir'),
        join(this.own, COMMON),
      );
      out.push(...['HEAD', 'index'].map((name) => join(this.gitDir as string, name)));
      const trees = dirname(this.own);
      for (const name of FencePlace.list(trees))
        if (join(trees, name) !== this.own) out.push(join(trees, name));
    } else if (existsSync(join(this.root, '.git')) && !this.isDir(join(this.root, '.git')))
      out.push(join(this.root, '.git'));
    for (const nested of this.nested()) {
      if (!this.isDir(nested)) out.push(nested);
      else out.push(...GIT_GUARD.map((name) => join(nested, name)));
    }
    return out;
  }

  /** 아직 없으면 빈 채로 세워 막을 폴더 (Linux). git에는 빈 폴더가 보이지 않는다 */
  get stands(): readonly string[] {
    const dirs = GUARD_DIRS.map((name) => join(this.root, name));
    return this.gitDir ? [...dirs, join(this.gitDir, 'hooks')] : dirs;
  }

  /** 막는 것들의 지금 모습. 명령 앞뒤로 견줘 그새 바뀐 것을 찾는다 (Linux는 아직 없는 파일을 막지 못한다) */
  marks(): ReadonlyMap<string, string> {
    const now = [...GUARD_DIRS, ...GUARD_FILES].map((name) => join(this.root, name));
    const nested = this.nested();
    return new Map(
      [...now, ...nested, ...this.strays(nested)].map((path) => {
        const at = lstatSync(path, { throwIfNoEntry: false });
        // 빈 폴더는 없는 것으로: 함께 도는 다른 명령이 막으려고 세운 것일 수 있다
        const none = !at || (at.isDirectory() && FencePlace.list(path).length === 0);
        return [path, none ? '' : `${at.ino} ${at.mtimeMs}`];
      }),
    );
  }

  /** 있으면 안 되는 commondir의 자리 (사본이 아닌 저장소). 생겼으면 격리가 치운다 */
  strays(nested: readonly string[] = this.nested()): string[] {
    const own = this.gitDir && this.own === this.gitDir ? [this.gitDir] : [];
    return [...own, ...nested].map((git) => join(git, COMMON));
  }

  /** root 아래에 따로 있는 저장소의 .git (맨 위 것은 빼고) */
  nested(): string[] {
    const found: string[] = [];
    let line = [this.root];
    let seen = 0;
    for (let depth = 0; depth < WALK_DEPTH && line.length > 0; depth++) {
      const next: string[] = [];
      for (const dir of line) {
        if (++seen > WALK_MAX) return found;
        let items: import('node:fs').Dirent[];
        try {
          items = readdirSync(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const item of items) {
          if (item.name === '.git') {
            if (dir !== this.root) found.push(join(dir, '.git'));
          } else if (item.isDirectory() && !SKIP.has(item.name)) next.push(join(dir, item.name));
        }
      }
      line = next;
    }
    return found;
  }

  private isDir(path: string): boolean {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  }

  private static home(): string {
    try {
      return realpathSync(homedir());
    } catch {
      return homedir();
    }
  }

  private static list(dir: string): string[] {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  }

  private static top(cwd: string): string | null {
    for (let at = cwd; ; at = dirname(at)) {
      if (existsSync(join(at, '.git'))) return at;
      if (dirname(at) === at) return null;
    }
  }

  /**
   * git 폴더: 보통은 .git, 사본 · 하위 저장소는 .git 파일이 가리키는 곳. 그 파일은 저장소의 코드가 고칠 수 있었으니
   * 가리킨 쪽도 이 폴더를 가리킬 때만 연다
   */
  private static git(top: string): { common: string; own: string } | null {
    const at = join(top, '.git');
    try {
      const real = realpathSync(at);
      if (statSync(real).isDirectory())
        return within(real, top) && !existsSync(join(real, COMMON))
          ? { common: real, own: real }
          : null;
      const to = /^gitdir: (.+?)\s*$/.exec(readFileSync(real, 'utf8'))?.[1];
      if (!to) return null;
      const own = realpathSync(resolve(top, to));
      if (basename(dirname(own)) === 'worktrees') {
        const back = readFileSync(join(own, 'gitdir'), 'utf8').trim();
        if (realpathSync(resolve(own, back)) !== real) return null;
        const common = realpathSync(resolve(own, readFileSync(join(own, COMMON), 'utf8').trim()));
        return common === dirname(dirname(own)) ? { common, own } : null;
      }
      if (existsSync(join(own, COMMON))) return null;
      const tree = /^\s*worktree\s*=\s*(.+?)\s*$/m.exec(
        readFileSync(join(own, 'config'), 'utf8'),
      )?.[1];
      return tree && realpathSync(resolve(own, tree)) === realpathSync(top)
        ? { common: own, own }
        : null;
    } catch {
      return null;
    }
  }
}
