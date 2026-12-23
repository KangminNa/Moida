import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileUndo } from '../files/file-undo';
import type { Git } from './git';
import type { WorkspaceEntry } from './workspace-book';

// 테스트를 돌린 사본의 뒷정리와 셈 (O4c 2026-12-23, docs/허브.md 5u). 돌리기 전에 모두 커밋해 두므로,
// 끝난 뒤 git이 바뀌었다고 하는 것은 테스트가 남긴 것이다. 그것만 되돌리고 내용은 먼저 이 컴퓨터에 7일 남긴다.
// 저장소가 무시하는 것(node_modules · 빌드 결과)은 보지 않는다
export class CheckTree {
  /** 이보다 많이 남기면 되돌리지 않고 알린다 (사본을 다 남길 수 없다) */
  private static readonly FILES = 500;
  private static readonly BYTES = 200 * 1024 * 1024;
  private static readonly TEST =
    /(^|\/)(tests?|__tests__|__snapshots__|specs?|e2e)\/|(^|\/)test_[^/]+\.py$|[._-](test|spec)s?\.[^/]+$/i;

  constructor(
    private readonly git: Git,
    private readonly undo: Pick<FileUndo, 'keep'>,
  ) {}

  /**
   * 테스트가 남긴 것을 되돌린다. until(명령이 끝난 때) 뒤에 고친 것은 테스트의 것이 아니라 그대로 둔다.
   * 하지 못했으면 그 까닭, 다 했으면 null
   */
  async revert(entry: WorkspaceEntry, until: number): Promise<string | null> {
    const args = ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'];
    const lines = (await this.git.run(entry.path, args)).split('\0').filter((l) => l !== '');
    // 안에 든 다른 저장소는 폴더째라 건드리지 않는다
    const left = lines.map((l) => ({ fresh: l.startsWith('??'), path: l.slice(3) }));
    const found: typeof left = [];
    const real: string[] = [];
    let bytes = 0;
    for (const file of left.filter((f) => !f.path.endsWith('/'))) {
      const at = join(entry.path, file.path);
      const stat = await lstat(at).catch(() => null);
      if (stat && stat.mtimeMs > until) continue;
      found.push(file);
      if (!stat?.isFile()) continue;
      real.push(at);
      bytes += stat.size;
    }
    if (found.length === 0) return null;
    if (found.length > CheckTree.FILES || bytes > CheckTree.BYTES)
      return `테스트가 파일 ${found.length}개를 남겨 되돌리지 않았어요. 저장소가 무시하게(.gitignore) 해 주세요`;
    for (const at of real) await this.undo.keep(at);
    const tracked = found.filter((f) => !f.fresh).map((f) => f.path);
    if (tracked.length > 0)
      await this.git.run(
        entry.path,
        [
          '--literal-pathspecs',
          'restore',
          '--source=HEAD',
          '--staged',
          '--worktree',
          '--pathspec-from-file=-',
          '--pathspec-file-nul',
        ],
        tracked.join('\0'),
      );
    for (const { path } of found.filter((f) => f.fresh))
      await rm(join(entry.path, path), { force: true });
    return null;
  }

  static isTest(path: string): boolean {
    return CheckTree.TEST.test(path);
  }

  /** 시작한 커밋 뒤로 고치거나 지운 테스트 파일 수. 새로 더한 것은 세지 않는다 */
  async tests(entry: WorkspaceEntry, commit: string): Promise<number> {
    const args = ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=MDT', entry.base];
    const out = await this.git.run(entry.path, [...args, commit, '--']);
    return out.split('\0').filter((path) => CheckTree.isTest(path)).length;
  }
}
