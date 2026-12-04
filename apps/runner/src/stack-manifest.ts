import { lstat, readFile, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';

// 저장소의 선언 파일 읽기 (RepoStack이 쓴다, docs/운영.md 13.2 P2). 라이브러리 없이 필요한 만큼만 읽는다:
// JSON(devcontainer.json의 주석 · 끝 쉼표 허용)과 TOML의 표 머리([tool.poetry]) 있는지.
// 파일은 저장소 맨 위의 정해진 이름만, 보통 파일만(링크 · 폴더 · 장치는 건너뛴다), 크기 한도 안에서만 읽는다.
// 저장소 밖을 가리키는 링크를 따라가지 않게 실제 경로가 저장소 안인지도 본다
export class StackManifest {
  /** 글을 읽는 선언 파일 */
  static readonly TEXTS: readonly string[] = [
    '.devcontainer/devcontainer.json',
    '.tool-versions',
    '.nvmrc',
    'package.json',
    'pyproject.toml',
    'requirements.txt',
    'go.mod',
    'Cargo.toml',
    'Makefile',
    // 저장소의 훅 (docs/운영.md D28, RepoHooks가 16KB까지만 읽는다)
    '.moida/hooks.json',
  ];
  /** 있는지만 보는 잠금 파일 (크고, 글은 쓰지 않는다) */
  static readonly MARKS: readonly string[] = [
    'pnpm-lock.yaml',
    'package-lock.json',
    'yarn.lock',
    'bun.lockb',
    'uv.lock',
  ];
  static readonly SIZE_MAX = 256 * 1024;

  /** 저장소 폴더에서 선언 파일을 읽는다 (이름 → 글, 잠금 파일은 빈 글). 못 읽는 것은 없는 것으로 */
  static async read(root: string): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    let base: string;
    try {
      base = await realpath(root);
    } catch {
      return files;
    }
    for (const name of [...StackManifest.TEXTS, ...StackManifest.MARKS]) {
      const mark = StackManifest.MARKS.includes(name);
      const text = await StackManifest.one(base, name, mark);
      if (text !== null) files.set(name, text);
    }
    return files;
  }

  private static async one(base: string, name: string, mark: boolean): Promise<string | null> {
    const path = join(base, name);
    try {
      const stat = await lstat(path);
      if (!stat.isFile()) return null;
      // 중간 폴더(.devcontainer)가 링크여도 저장소 밖이면 읽지 않는다
      if ((await realpath(path)) !== path || !path.startsWith(`${base}${sep}`)) return null;
      if (mark) return '';
      if (stat.size > StackManifest.SIZE_MAX) return null;
      return await readFile(path, 'utf8');
    } catch {
      return null;
    }
  }

  /** JSON 객체. 주석(// · 블록)과 끝 쉼표를 지우고 읽는다 (devcontainer.json). 객체가 아니거나 틀리면 null */
  static json(text: string | undefined): Readonly<Record<string, unknown>> | null {
    if (text === undefined || text.length > StackManifest.SIZE_MAX) return null;
    try {
      const value: unknown = JSON.parse(StackManifest.plain(text));
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }

  /** 객체가 아니면 빈 객체 */
  static record(value: unknown): Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  /** TOML에 그 표 머리가 있는가 ([tool.poetry] · [tool.poetry.dependencies]) */
  static hasTable(text: string | undefined, table: string): boolean {
    if (text === undefined) return false;
    return text.split('\n').some((row) => {
      const head = /^\s*\[\[?\s*([A-Za-z0-9_.-]+)\s*\]\]?/.exec(row)?.[1];
      return head === table || head?.startsWith(`${table}.`) === true;
    });
  }

  /** 글자열 밖의 주석과 끝 쉼표를 지운다 (한 번 훑는다) */
  private static plain(text: string): string {
    let out = '';
    let i = 0;
    while (i < text.length) {
      const ch = text[i] as string;
      const next = text[i + 1];
      if (ch === '"') {
        const start = i;
        i++;
        while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
        i++;
        out += text.slice(start, i);
      } else if (ch === '/' && next === '/') {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (ch === '/' && next === '*') {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? text.length : end + 2;
      } else {
        out += ch;
        i++;
      }
    }
    return out.replace(/,(\s*[}\]])/g, '$1');
  }
}
