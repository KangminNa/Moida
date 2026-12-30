import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';

/** 저장소를 받는 폴더 하나 (기본 ~/code). 사람이 바꾸면 다음에도 그 자리 */
export class CodeHome {
  private path: string;

  constructor(
    private readonly file: string,
    private readonly user: string = homedir(),
  ) {
    this.path = this.read() ?? join(user, 'code');
  }

  get dir(): string {
    return this.path;
  }

  set(path: string): void {
    this.path = path.length > 1 ? path.replace(/[\\/]+$/, '') || path : path;
    // 드라이브의 맨 위(C:)는 끝의 빗금이 있어야 그 자리다
    if (/^[A-Za-z]:$/.test(this.path)) this.path += sep;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, JSON.stringify({ path: this.path }), { mode: 0o600 });
  }

  /** 화면에 보이는 모양: 집 폴더는 ~로 */
  short(path: string = this.path): string {
    return path === this.user || path.startsWith(this.user + sep)
      ? `~${path.slice(this.user.length)}`
      : path;
  }

  /** 받을 폴더를 새로 만든다. 이미 있으면 null: 남의 폴더에 받거나 지우지 않게 여기서만 만든다 */
  async make(name: string): Promise<string | null> {
    const to = join(this.path, name);
    await mkdir(this.path, { recursive: true });
    try {
      await mkdir(to);
      return to;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
      throw error;
    }
  }

  /** 겹치지 않는 이름: 이름-2, 이름-3 … */
  free(name: string): string {
    for (let n = 2; ; n++) if (!existsSync(join(this.path, `${name}-${n}`))) return `${name}-${n}`;
  }

  private read(): string | null {
    try {
      const { path } = JSON.parse(readFileSync(this.file, 'utf8')) as { path?: unknown };
      return typeof path === 'string' && isAbsolute(path) ? path : null;
    } catch {
      return null;
    }
  }
}
