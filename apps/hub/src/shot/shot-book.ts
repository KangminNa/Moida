import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { ShotFacts } from './shot-page';

export type ShotSide = 'before' | 'after';

/** 보관한 사진 한 장 */
export interface KeptShot extends ShotFacts {
  readonly path: string;
  readonly width: number;
  readonly height: number;
  readonly side: ShotSide;
  readonly at: string;
  /** Moda가 사진을 보고 적은 한 줄 */
  readonly note: string | null;
  /** JPEG, base64 */
  readonly image: string;
}

/** 작업 하나의 사진들과, 그것을 찍은 개발 서버 */
export interface ShotPages {
  readonly procId: string;
  readonly origin: string;
  /** 서버에 올릴 때 밝히는 스크립트 */
  readonly scriptId: string;
  readonly shots: readonly KeptShot[];
}

const DAYS = 7;
/** 작업 하나에 두는 페이지 수 */
const PATHS = 4;
const CHAT = /^[0-9a-f-]{36}$/i;

// 작업마다 전후 사진 (docs/허브.md 5d-3장). 서버와 같이 7일 두고 앱을 켤 때 지난 것을 지운다
export class ShotBook {
  constructor(private readonly dir: string) {
    this.prune();
  }

  read(chatId: string): ShotPages | null {
    if (!CHAT.test(chatId)) return null;
    try {
      return JSON.parse(readFileSync(this.file(chatId), 'utf8')) as ShotPages;
    } catch {
      return null;
    }
  }

  /** 한 페이지를 찍은 것. 고치기 전이면 그 페이지를 새로 시작하고, 고친 뒤면 앞의 고친 뒤를 바꾼다 */
  add(chatId: string, now: Omit<ShotPages, 'shots'>, taken: readonly KeptShot[]): void {
    const path = taken[0]?.path;
    if (!CHAT.test(chatId) || path === undefined) return;
    const before = taken[0]?.side === 'before';
    const all = this.read(chatId)?.shots ?? [];
    const rest = all.filter((s) => s.path !== path);
    const mine = before ? [] : all.filter((s) => s.path === path && s.side === 'before');
    const paths = [...new Set(rest.map((s) => s.path))].slice(-(PATHS - 1));
    const shots = [...rest.filter((s) => paths.includes(s.path)), ...mine, ...taken];
    this.write(chatId, { ...now, shots });
  }

  /** 고치기 전 사진에서 본 문제 */
  note(chatId: string, path: string, note: string): void {
    const pages = this.read(chatId);
    if (!pages) return;
    const shots = pages.shots.map((s) =>
      s.path === path && s.side === 'before' ? { ...s, note } : s,
    );
    this.write(chatId, { ...pages, shots });
  }

  private write(chatId: string, pages: ShotPages): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(chatId);
    writeFileSync(`${file}.new`, JSON.stringify(pages), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }

  private file(chatId: string): string {
    return join(this.dir, `${chatId}.json`);
  }

  private prune(): void {
    const old = Date.now() - DAYS * 86_400_000;
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    for (const name of names) {
      const file = join(this.dir, name);
      if ((statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) < old)
        rmSync(file, { force: true });
    }
  }
}
