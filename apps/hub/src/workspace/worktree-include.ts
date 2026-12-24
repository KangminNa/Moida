import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { ObeyedPaths } from '../files/obeyed-paths';
import type { Git } from './git';

/** 가져온 파일 하나: 저장소 안의 경로(/로 나눔)와 가져온 때의 크기 · 고친 때 */
export interface CopiedFile {
  readonly path: string;
  readonly size: number;
  readonly mtime: number;
}

// 원본의 .worktreeinclude에 적은 파일(.env 등)을 사본으로 가져온다 (O2, docs/허브.md 5n).
// 한 줄에 저장소 안의 경로 하나(파일이나 폴더), #은 설명. 저장소가 무시하는 파일만 가져온다 (커밋한 파일은 사본에 이미 있다).
// 저장소 밖을 가리키는 경로 · 심볼릭 링크는 건너뛴다
export class WorktreeInclude {
  static readonly FILE = '.worktreeinclude';
  private static readonly MAX_FILES = 5000;
  private static readonly MAX_BYTES = 500 * 1024 * 1024;

  constructor(
    private readonly git: Git,
    private readonly source: string,
    private readonly target: string,
  ) {}

  async copy(): Promise<CopiedFile[]> {
    const text = await readFile(join(this.source, WorktreeInclude.FILE), 'utf8').catch(() => '');
    const found: string[] = [];
    for (const path of WorktreeInclude.paths(text)) await this.walk(path, found);
    const files = await this.ignored([...new Set(found)]);
    const root = await realpath(this.source);
    const copied: CopiedFile[] = [];
    let bytes = 0;
    for (const path of files) {
      const from = join(this.source, path);
      const { size } = await stat(from);
      bytes += size;
      if (bytes > WorktreeInclude.MAX_BYTES)
        throw new Error(`${WorktreeInclude.FILE}에 적은 파일이 500MB를 넘어요`);
      if (!WorktreeInclude.inside(root, await realpath(from))) continue;
      const one = await this.one(from, path);
      if (one) copied.push(one);
    }
    return copied;
  }

  /** 적힌 경로들. 절대 경로 · 위로 올라가는 경로는 뺀다 */
  static paths(text: string): string[] {
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'))
      .map((line) =>
        line
          .replace(/\\/g, '/')
          .replace(/^\.?\/+/, '')
          .replace(/\/+$/, ''),
      )
      .filter((p) => p !== '' && !isAbsolute(p) && !/^[A-Za-z]:/.test(p))
      .filter((p) => !p.split('/').includes('..') && !ObeyedPaths.git(p));
  }

  static inside(root: string, path: string): boolean {
    const way = relative(root, path);
    return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way);
  }

  private async walk(path: string, found: string[]): Promise<void> {
    const info = await lstat(join(this.source, path)).catch(() => null);
    if (info?.isFile()) found.push(path);
    if (found.length > WorktreeInclude.MAX_FILES)
      throw new Error(
        `${WorktreeInclude.FILE}에 적은 파일이 ${WorktreeInclude.MAX_FILES}개를 넘어요`,
      );
    if (!info?.isDirectory()) return;
    for (const name of await readdir(join(this.source, path)))
      if (!ObeyedPaths.git(name)) await this.walk(`${path}/${name}`, found);
  }

  private async ignored(paths: readonly string[]): Promise<string[]> {
    if (paths.length === 0) return [];
    const input = `${paths.join('\0')}\0`;
    const out = await this.git.ask(this.source, ['check-ignore', '-z', '--stdin'], input);
    return (out ?? '').split('\0').filter((p) => p !== '');
  }

  private async one(from: string, path: string): Promise<CopiedFile | null> {
    const to = join(this.target, path);
    await mkdir(dirname(to), { recursive: true });
    // 사본의 폴더가 밖을 가리키는 링크면 쓰지 않는다
    const parent = await realpath(dirname(to));
    const root = await realpath(this.target);
    if (parent !== root && !WorktreeInclude.inside(root, parent)) return null;
    try {
      await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
      throw error;
    }
    const { size, mtimeMs } = await stat(to);
    return { path, size, mtime: mtimeMs };
  }
}
