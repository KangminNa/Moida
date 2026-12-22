import { rm } from 'node:fs/promises';
import { FilePaths } from '../files/file-paths';
import type { FileUndo } from '../files/file-undo';
import { type Git, GitError } from '../workspace/git';
import { CodeError } from './code-error';
import type { CodeFiles } from './code-files';
import { type CodeSide, CodeText } from './code-text';

export interface CodeChange {
  readonly path: string;
  readonly kind: 'added' | 'modified' | 'deleted';
  /** 더하고 뺀 줄. 글이 아니거나 아직 git에 없는 파일이면 null */
  readonly plus: number | null;
  readonly minus: number | null;
  readonly secret: boolean;
}

export interface CodeChanges {
  readonly branch: string | null;
  readonly files: readonly CodeChange[];
  readonly more: boolean;
}

// 저장소의 바뀐 것 (O3, docs/허브.md 5o): 목록 · 앞뒤 내용 · 되돌리기. 견주는 앞은 HEAD(커밋 안 한 것)나 시작한 커밋.
// 저장소의 안쪽 폴더에서도 그 폴더 아래만 본다. git은 앱이 정한 명령만 부른다
export class CodeRepo {
  private static readonly SHOWN = 500;

  constructor(
    private readonly git: Git,
    private readonly files: CodeFiles,
    private readonly undo: Pick<FileUndo, 'keep'>,
  ) {}

  async list(since: string | null): Promise<CodeChanges> {
    const base = await this.base(since);
    const diff = (...how: string[]) =>
      this.run('diff', ...how, '-z', '--no-renames', '--no-ext-diff', '--relative', base, '--');
    const [branch, names, counts, fresh] = await Promise.all([
      this.git.ask(this.dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      diff('--name-status'),
      diff('--numstat', '--no-textconv'),
      this.fresh(),
    ]);
    const lines = new Map(
      counts.split('\0').map((row) => {
        const [plus, minus, ...path] = row.split('\t');
        return [path.join('\t'), [plus, minus].map((n) => (n && n !== '-' ? Number(n) : null))];
      }),
    );
    const all = new Map<string, CodeChange>();
    const fields = names.split('\0');
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const path = fields[i + 1] as string;
      const kind = fields[i] === 'A' ? 'added' : fields[i] === 'D' ? 'deleted' : 'modified';
      const [plus = null, minus = null] = lines.get(path) ?? [];
      all.set(path, { path, kind, plus, minus, secret: FilePaths.secret(path) });
    }
    for (const path of fresh) {
      // 커밋에는 있고 git에서만 뺀 파일은 지운 것이 아니라 바뀐 것이다
      const kind = all.has(path) ? 'modified' : 'added';
      all.set(path, { path, kind, plus: null, minus: null, secret: FilePaths.secret(path) });
    }
    const files = [...all.values()].sort((a, b) => a.path.localeCompare(b.path));
    return {
      branch: branch || null,
      files: files.slice(0, CodeRepo.SHOWN),
      more: files.length > CodeRepo.SHOWN,
    };
  }

  /** 앞뒤 내용. 비밀 파일이면 양쪽 다 열지 않는다 */
  async pair(path: string, since: string | null): Promise<{ before: CodeSide; after: CodeSide }> {
    const after = await this.files.read(path);
    if (after.why === 'secret_file' || after.why === 'not_found')
      return { before: CodeText.none(after.why), after };
    return { before: await this.before(path, await this.base(since)), after };
  }

  /**
   * 고른 파일을 마지막 커밋으로 되돌린다. 지금 내용은 먼저 이 컴퓨터에 남긴다 (앱의 되돌리기 목록).
   * 새 파일은 남긴 뒤 지운다. 남기지 못한 파일은 건드리지 않는다
   */
  async discard(paths: readonly string[]): Promise<void> {
    const base = await this.base(null);
    const steps: { path: string; real: string; there: boolean; tracked: boolean }[] = [];
    for (const path of paths) {
      const real = await this.files.locate(path);
      const plain = await this.files.plain(path);
      const tracked = await this.has(base, path);
      if (plain === false) throw new CodeError('not_file');
      if (plain === null && !tracked) throw new CodeError('not_found');
      steps.push({ path, real, there: plain !== null, tracked });
    }
    for (const { path, real, there, tracked } of steps) {
      if (there) await this.undo.keep(real);
      const spec = `:(top,literal)${await this.fromTop(path)}`;
      if (tracked) {
        await this.run('restore', `--source=${base}`, '--staged', '--worktree', '--', spec);
        continue;
      }
      await this.run('rm', '--cached', '--quiet', '--force', '--ignore-unmatch', '--', spec);
      await rm(real);
    }
  }

  private get dir(): string {
    return this.files.dir;
  }

  /** 견줄 커밋. 커밋이 없는 저장소는 빈 나무 */
  private async base(since: string | null): Promise<string> {
    const verify = (ref: string) =>
      this.git.ask(this.dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    try {
      if ((await this.git.ask(this.dir, ['rev-parse', '--is-inside-work-tree'])) !== 'true')
        throw new CodeError('not_a_repo');
      const found = await verify(since ?? 'HEAD');
      if (found) return found;
      if (since !== null) throw new CodeError('not_found');
      return (await this.run('hash-object', '-t', 'tree', '--stdin')).trim();
    } catch (error) {
      if (error instanceof GitError && error.missing) throw new CodeError('no_git');
      throw error;
    }
  }

  private async before(path: string, base: string): Promise<CodeSide> {
    const spec = `${base}:./${path}`;
    const size = await this.git.ask(this.dir, ['cat-file', '-s', spec]);
    if (size === null) return CodeText.none('missing');
    if (Number(size) > CodeText.MAX) return CodeText.none('too_large');
    const bytes = await this.git.bytes(this.dir, ['cat-file', 'blob', spec]).catch(() => null);
    return bytes === null ? CodeText.none('not_file') : CodeText.side(bytes);
  }

  private async has(base: string, path: string): Promise<boolean> {
    return (await this.git.ask(this.dir, ['cat-file', '-e', `${base}:./${path}`])) !== null;
  }

  /** git에 아직 없는 파일 (무시하는 것 빼고). 안에 든 다른 저장소는 폴더째라 뺀다 */
  private async fresh(): Promise<string[]> {
    const out = await this.run('ls-files', '-z', '--others', '--exclude-standard');
    return out.split('\0').filter((path) => path !== '' && !path.endsWith('/'));
  }

  private async fromTop(path: string): Promise<string> {
    return (await this.run('rev-parse', '--show-prefix')).replace(/\n$/, '') + path;
  }

  private run(...args: string[]): Promise<string> {
    return this.git.run(this.dir, args);
  }
}
