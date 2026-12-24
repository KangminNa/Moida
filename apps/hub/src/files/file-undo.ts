import { randomUUID } from 'node:crypto';
import {
  appendFile,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FilePaths } from './file-paths';

// 덮어쓰기 전에 원래 파일을 남긴다 (H3, docs/허브.md 8f장). 확인 창 대신 되돌릴 길을 둔다.
// ~/.moida/undo/<날짜>/<시각>-<이름>에 복사하고, 7일 지난 날짜 폴더는 지운다 (허브가 만든 사본만).
// ~/.moida는 비밀 폴더라 Moda는 이 사본을 읽지 못한다. 되돌리기는 그 컴퓨터의 사람이 앱 화면에서 한다 (H3b):
// 사본마다 원래 경로를 index.jsonl에 적고, 되돌릴 때는 지금 파일도 먼저 사본으로 남긴다 (되돌리기도 되돌릴 수 있게).
// 서버 · 웹에는 이 길이 없다

const KEEP_DAYS = 7;
const LIST_MAX = 50;

export interface UndoItem {
  readonly id: string;
  /** 원래 파일 */
  readonly path: string;
  readonly at: string;
}

interface UndoLine extends UndoItem {
  readonly copy: string;
}

export class FileUndo {
  private listener: (() => void) | null = null;

  constructor(private readonly dir: string = join(homedir(), '.moida', 'undo')) {}

  /** 사본이 생기거나 줄 때 (앱 화면의 되돌리기 목록) */
  onChange(fn: () => void): void {
    this.listener = fn;
  }

  /** 원래 파일을 복사해 두고 그 경로를 돌려준다 */
  async keep(real: string, now = new Date()): Promise<string> {
    const day = now.toISOString().slice(0, 10);
    const time = now.toISOString().slice(11, 23).replace(/[:.]/g, '');
    const folder = join(this.dir, day);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const copy = join(folder, `${time}-${FilePaths.baseName(real)}`).replace(/\\/g, '/');
    await copyFile(real, copy);
    const line: UndoLine = { id: randomUUID(), path: real, at: now.toISOString(), copy };
    await appendFile(this.index, `${JSON.stringify(line)}\n`, { mode: 0o600 });
    this.listener?.();
    return copy;
  }

  /** 되돌릴 수 있는 사본 (새 것부터 50개) */
  async list(): Promise<UndoItem[]> {
    const lines = await this.lines();
    const live: UndoItem[] = [];
    for (const line of lines.reverse()) {
      if (live.length >= LIST_MAX) break;
      if (await stat(line.copy).catch(() => null))
        live.push({ id: line.id, path: line.path, at: line.at });
    }
    return live;
  }

  /** 사본을 원래 자리에 되돌린다. 지금 파일이 있으면 그것도 먼저 사본으로. 그사이 폴더나 링크가 됐으면 그대로 둔다 */
  async restore(id: string, now = new Date()): Promise<boolean> {
    const line = (await this.lines()).find((l) => l.id === id);
    if (!line || !(await stat(line.copy).catch(() => null))) return false;
    const there = await lstat(line.path).catch(() => null);
    if (there && !there.isFile()) return false;
    if (there) await this.keep(line.path, now);
    await copyFile(line.copy, line.path);
    this.listener?.();
    return true;
  }

  /** 7일 지난 날짜 폴더를 지운다. 폴더가 없으면 그대로 */
  async prune(now = new Date()): Promise<void> {
    const oldest = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    const days = await readdir(this.dir).catch(() => [] as string[]);
    let gone = false;
    for (const day of days)
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < oldest) {
        await rm(join(this.dir, day), { recursive: true, force: true });
        gone = true;
      }
    if (!gone) return;
    const keep = (await this.lines()).filter((l) => l.at.slice(0, 10) >= oldest);
    await writeFile(this.index, keep.map((l) => `${JSON.stringify(l)}\n`).join(''), {
      mode: 0o600,
    });
  }

  private get index(): string {
    return join(this.dir, 'index.jsonl');
  }

  private async lines(): Promise<UndoLine[]> {
    const text = await readFile(this.index, 'utf8').catch(() => '');
    const out: UndoLine[] = [];
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      try {
        const l = JSON.parse(raw) as UndoLine;
        if (typeof l.id === 'string' && typeof l.path === 'string' && typeof l.copy === 'string')
          out.push(l);
      } catch {}
    }
    return out;
  }
}
