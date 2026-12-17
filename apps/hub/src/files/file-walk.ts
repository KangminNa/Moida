import type { Dirent } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { FilePaths } from './file-paths';

// 폴더를 걸으며 목록 · 찾기 (파일 손의 list · find, H3). 비밀 파일 · .git · node_modules 안으로는 들어가지 않는다.
// 한도: 목록 500개, 찾기는 파일 5,000개를 보거나 5초가 지나면 끊고 truncated를 단다

const SKIP_DIRS = new Set(['.git', 'node_modules']);
const LIST_MAX = 500;
const VISIT_MAX = 5000;
const FIND_MS = 5000;
/** 글을 찾아볼 파일의 크기 한도 */
const GREP_BYTES = 1_000_000;

export interface FileEntry {
  readonly path: string;
  readonly type: 'file' | 'dir' | 'link' | 'other';
  readonly size?: number;
  readonly modifiedAt?: string;
  readonly secure?: true;
}

export interface FileMatch {
  readonly path: string;
  readonly line?: number;
  readonly text?: string;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 폴더 걷기 한 곳. 목록 · 찾기가 같은 한도 · 건너뛸 폴더를 쓴다
export class FileWalk {
  /** base 아래를 depth(1~3)까지. path는 base에서의 상대 경로 */
  static async list(
    base: string,
    depth: number,
  ): Promise<{ entries: FileEntry[]; truncated: boolean }> {
    const entries: FileEntry[] = [];
    const walk = async (dir: string, rel: string, left: number): Promise<boolean> => {
      for (const d of await FileWalk.children(dir)) {
        if (entries.length >= LIST_MAX) return false;
        const path = rel ? `${rel}/${d.name}` : d.name;
        const full = `${dir}/${d.name}`;
        if (FilePaths.secret(full)) {
          entries.push({ path, type: FileWalk.typeOf(d), secure: true });
          continue;
        }
        const info = d.isFile() ? await stat(full).catch(() => null) : null;
        entries.push({
          path,
          type: FileWalk.typeOf(d),
          ...(info ? { size: info.size, modifiedAt: info.mtime.toISOString() } : {}),
        });
        if (d.isDirectory() && left > 1 && !SKIP_DIRS.has(d.name))
          if (!(await walk(full, path, left - 1))) return false;
      }
      return true;
    };
    const done = await walk(base, '', depth);
    return { entries, truncated: !done };
  }

  /** 이름(* ? 무늬, 대소문자 없이) · 글로 찾기. 글은 파일마다 처음 세 줄 */
  static async find(
    base: string,
    name: RegExp | null,
    text: string | null,
    max: number,
    signal: AbortSignal,
  ): Promise<{ matches: FileMatch[]; truncated: boolean }> {
    const matches: FileMatch[] = [];
    const until = Date.now() + FIND_MS;
    let visited = 0;
    const stack = [{ dir: base, rel: '' }];
    while (stack.length > 0) {
      if (signal.aborted || Date.now() > until || visited >= VISIT_MAX || matches.length >= max)
        return { matches, truncated: true };
      const { dir, rel } = stack.pop() as { dir: string; rel: string };
      for (const d of await FileWalk.children(dir)) {
        const path = rel ? `${rel}/${d.name}` : d.name;
        const full = `${dir}/${d.name}`;
        if (FilePaths.secret(full)) continue;
        if (d.isDirectory()) {
          if (!SKIP_DIRS.has(d.name)) stack.push({ dir: full, rel: path });
          continue;
        }
        if (!d.isFile()) continue;
        visited += 1;
        if (name && !name.test(d.name)) continue;
        if (text === null) matches.push({ path });
        else for (const m of await FileWalk.grep(full, text)) matches.push({ path, ...m });
        if (matches.length >= max) return { matches: matches.slice(0, max), truncated: true };
      }
    }
    return { matches, truncated: false };
  }

  /** * ? 무늬를 정규식으로 (대소문자 없이) */
  static glob(pattern: string): RegExp {
    const body = pattern
      .split('')
      .map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
      .join('');
    return new RegExp(`^${body}$`, 'i');
  }

  /** 앞 8KB에 0 바이트가 있으면 글이 아니다 */
  static binary(head: Buffer): boolean {
    return head.subarray(0, 8192).includes(0);
  }

  private static async grep(file: string, text: string): Promise<{ line: number; text: string }[]> {
    const handle = await open(file, 'r').catch(() => null);
    if (!handle) return [];
    try {
      const buffer = Buffer.alloc(GREP_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, GREP_BYTES, 0);
      const body = buffer.subarray(0, bytesRead);
      if (FileWalk.binary(body)) return [];
      const out: { line: number; text: string }[] = [];
      const lines = body.toString('utf8').split('\n');
      for (let i = 0; i < lines.length && out.length < 3; i++)
        if (lines[i]?.includes(text))
          out.push({ line: i + 1, text: (lines[i] ?? '').trim().slice(0, 200) });
      return out;
    } finally {
      await handle.close();
    }
  }

  private static async children(dir: string): Promise<Dirent[]> {
    const list = await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[]);
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  private static typeOf(d: Dirent): FileEntry['type'] {
    if (d.isSymbolicLink()) return 'link';
    if (d.isDirectory()) return 'dir';
    return d.isFile() ? 'file' : 'other';
  }
}
