import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionFile } from './session-files';

/** 파일 하나를 어디까지 보냈나 */
export interface Pushed {
  /** 그때 파일의 크기(압축본이면 압축된 크기) · 바뀐 때(ms). 둘 다 같으면 다시 보지 않는다 */
  size: number;
  mtime: number;
  /** 서버가 받은 원본 바이트 끝 (압축본이면 푼 바이트) */
  sent: number;
  /** 함께 보낸 바깥 제목 (Codex thread_name). 없으면 null */
  title: string | null;
}

// ~/.moida/sessions-pushed.json: moida session push가 보낸 자리 { "<도구>/<파일 키>": Pushed } (S1e, docs/세션.md 5장).
// 빨리 건너뛰기 위한 기억일 뿐이고 원본은 서버다: 서버가 다른 자리를 말하면(409 session_gap) 그 자리를 따른다.
// 내용은 없고 파일 이름 · 크기 · 제목만 있다.
export class PushedFiles {
  private readonly all: Record<string, Pushed>;

  /** name: 기기마다 다른 기억 (서버의 자리는 기기마다라서. CLI sessions-pushed.json · 허브 hub-sessions-pushed.json) */
  constructor(
    private readonly dir: string,
    private readonly name = 'sessions-pushed.json',
  ) {
    this.all = PushedFiles.read(this.file);
  }

  private get file(): string {
    return join(this.dir, this.name);
  }

  static key(file: SessionFile): string {
    return `${file.tool}/${file.key}`;
  }

  get(file: SessionFile): Pushed | undefined {
    return this.all[PushedFiles.key(file)];
  }

  /** 파일이 그대로인가 (크기 · 바뀐 때가 같고 제목도 같다) */
  same(file: SessionFile, title: string | null): boolean {
    const p = this.get(file);
    return (
      p !== undefined &&
      p.size === file.bytes &&
      p.mtime === file.mtime.getTime() &&
      p.title === title
    );
  }

  /** 기억하고 바로 파일에 쓴다 (중간에 멈춰도 보낸 데까지는 남게) */
  put(file: SessionFile, pushed: Pushed): void {
    this.all[PushedFiles.key(file)] = pushed;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.all)}\n`, { mode: 0o600 });
    renameSync(temp, this.file);
  }

  private static read(path: string): Record<string, Pushed> {
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      return raw && typeof raw === 'object' ? (raw as Record<string, Pushed>) : {};
    } catch {
      return {};
    }
  }
}
