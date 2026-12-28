import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import type { SessionFile } from '@moida/transcript';

/** 이 컴퓨터의 세션이 있는 폴더 하나 (고르는 목록) */
export interface SeenFolder {
  readonly path: string;
  readonly sessions: number;
}

/** 앱 세션 탭의 "모으지 않을 폴더" (core → 앱 skip) */
export interface SkipView {
  readonly folders: readonly string[];
  /** 고를 만한 폴더. 사람이 고르기를 열기 전에는 null */
  readonly seen: readonly SeenFolder[] | null;
}

// 모으지 않을 폴더 (O5a, docs/팀.md): 여기서 시작한 세션은 서버로 보내지 않는다 (사람이 누르는 가져오기 · 저절로 모으기 ·
// 지난 세션 붙이기 모두). 하위 폴더도 함께 뺀다. 정하는 곳은 이 앱뿐이고 서버는 목록을 모른다.
// 세션의 폴더는 파일 앞부분의 cwd로 본다. 폴더를 알 수 없는 세션은 목록이 비어 있을 때만 보낸다
export class SessionSkip {
  static readonly MAX = 50;
  static readonly SEEN_MAX = 40;
  /** cwd를 찾을 만큼만 읽는다. Claude Code는 첫 줄들이 길 수 있다 (파일 되돌리기 기록) */
  private static readonly HEAD = 4 * 1024 * 1024;
  private static readonly CHUNK = 64 * 1024;
  private static readonly ZST_MAX = 64 * 1024 * 1024;
  private folders: readonly string[];
  private seen: readonly SeenFolder[] | null = null;
  private changed: () => void = () => {};
  /** 파일마다 한 번만 읽는다 (시작한 폴더는 바뀌지 않는다) */
  private readonly known = new Map<string, string>();

  constructor(
    private readonly file: string,
    private readonly home: string = homedir(),
  ) {
    this.folders = this.read();
  }

  /** 이 폴더의 것을 보내지 않는가. 폴더를 모르면 목록이 비어 있을 때만 보낸다 */
  covers(cwd: string | null): boolean {
    if (this.folders.length === 0) return false;
    if (!cwd) return true;
    const at = SessionSkip.key(cwd);
    return this.folders.some((f) => SessionSkip.within(at, SessionSkip.key(f)));
  }

  /** 목록이 바뀌면 부른다 (직접 연 세션 보기, 5p-4) */
  onChange(fn: () => void): void {
    this.changed = fn;
  }

  skips(file: SessionFile): boolean {
    return this.folders.length > 0 && this.covers(this.cwdOf(file));
  }

  /** 앱에서 더하기 · 빼기 (사람이 누를 때만) */
  set(folder: string, on: boolean): void {
    const path = SessionSkip.clean(folder);
    if (!path) return;
    const rest = this.folders.filter((f) => SessionSkip.key(f) !== SessionSkip.key(path));
    if (on && rest.length >= SessionSkip.MAX) return;
    this.write(on ? [...rest, path].sort() : rest);
    this.changed();
  }

  /** 고를 폴더 모으기: 세션이 많은 것부터. 둘 이상을 담은 위 폴더도 (홈 · 뿌리는 빼고) */
  look(files: readonly SessionFile[]): void {
    const count = new Map<string, number>();
    for (const file of files) {
      if (file.key.includes('/subagents/')) continue;
      const cwd = this.cwdOf(file);
      if (cwd) count.set(cwd, (count.get(cwd) ?? 0) + 1);
    }
    const above = new Map<string, { kids: number; sessions: number }>();
    for (const [path, sessions] of count) {
      const up = dirname(path);
      const top = SessionSkip.key(up) === SessionSkip.key(this.home) || dirname(up) === up;
      if (top || up === '.') continue;
      const was = above.get(up) ?? { kids: 0, sessions: 0 };
      above.set(up, { kids: was.kids + 1, sessions: was.sessions + sessions });
    }
    for (const [path, { kids, sessions }] of above)
      if (kids > 1) count.set(path, (count.get(path) ?? 0) + sessions);
    this.seen = [...count]
      .map(([path, sessions]) => ({ path, sessions }))
      .sort((a, b) => b.sessions - a.sessions || a.path.localeCompare(b.path))
      .slice(0, SessionSkip.SEEN_MAX);
  }

  view(): SkipView {
    return { folders: this.folders, seen: this.seen };
  }

  /** 세션을 연 폴더 */
  cwdOf(file: SessionFile): string | null {
    const known = this.known.get(file.path);
    if (known !== undefined) return known;
    const cwd = SessionSkip.headCwd(file.path);
    if (cwd) this.known.set(file.path, cwd);
    return cwd;
  }

  /** 파일 앞에서 처음 나오는 cwd (Claude Code는 줄의 cwd, Codex는 session_meta · turn_context의 payload.cwd) */
  private static headCwd(path: string): string | null {
    try {
      if (path.endsWith('.zst')) {
        const all = zstdDecompressSync(readFileSync(path), {
          maxOutputLength: SessionSkip.ZST_MAX,
        });
        return SessionSkip.cwdIn(all.toString('utf8').split('\n'));
      }
      const fd = openSync(path, 'r');
      try {
        const chunk = Buffer.alloc(SessionSkip.CHUNK);
        const parts: Buffer[] = [];
        for (let at = 0; at < SessionSkip.HEAD; ) {
          const n = readSync(fd, chunk, 0, chunk.length, at);
          if (n === 0) return SessionSkip.cwdIn(Buffer.concat(parts).toString('utf8').split('\n'));
          at += n;
          const end = chunk.subarray(0, n).lastIndexOf(10);
          if (end < 0) {
            parts.push(Buffer.from(chunk.subarray(0, n)));
            continue;
          }
          const text = Buffer.concat([...parts, chunk.subarray(0, end)]).toString('utf8');
          const cwd = SessionSkip.cwdIn(text.split('\n'));
          if (cwd) return cwd;
          parts.splice(0, parts.length, Buffer.from(chunk.subarray(end + 1, n)));
        }
        return null;
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
  }

  private static cwdIn(lines: readonly string[]): string | null {
    for (const line of lines) {
      if (!line.includes('"cwd"')) continue;
      try {
        const row = JSON.parse(line) as { cwd?: unknown; payload?: { cwd?: unknown } };
        const cwd = row.cwd ?? row.payload?.cwd;
        if (typeof cwd === 'string' && cwd) return cwd;
      } catch {}
    }
    return null;
  }

  private static within(path: string, folder: string): boolean {
    return path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);
  }

  /** 견주는 모양: Windows · macOS는 대소문자를 가리지 않는다 */
  private static key(path: string): string {
    const flat = path
      .normalize('NFC')
      .replaceAll('\\', '/')
      .replace(/(?<=.)\/+$/, '');
    return process.platform === 'linux' ? flat : flat.toLowerCase();
  }

  /** 절대 경로만. 뒤의 빗금은 뗀다 */
  private static clean(folder: string): string | null {
    const path = folder.trim().replace(/(?<=[^:\\/])[\\/]+$/, '');
    return path.length <= 1000 && /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(path) ? path : null;
  }

  private read(): readonly string[] {
    let raw: { folders?: unknown };
    try {
      raw = JSON.parse(readFileSync(this.file, 'utf8')) as { folders?: unknown };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      // 목록을 읽지 못하면 무엇을 빼야 하는지 모른다: 모두 보내지 않는다
      return ['/', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((d) => (d === '/' ? d : `${d}:\\`));
    }
    if (!Array.isArray(raw.folders)) return [];
    return raw.folders.filter((f): f is string => typeof f === 'string' && f.length > 0);
  }

  private write(folders: readonly string[]): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ folders }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.folders = folders;
  }
}
