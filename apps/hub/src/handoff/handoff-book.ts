import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';

/** 사람의 도구에서 맡긴 세션 하나 */
export interface HandoffEntry {
  readonly chatId: string;
  readonly tool: Tool;
  /** 맡긴 말을 한 폴더 */
  readonly cwd: string | null;
  readonly title: string;
  readonly branch: string | null;
  readonly at: string;
  /** 그 도구에 알린 마지막 모습. 아직이면 null */
  readonly told: string | null;
}

/** 서버가 준 그 세션의 지금 (agent_updates의 board 한 줄) */
export interface HandoffState {
  readonly chat_id: string;
  readonly state: string;
  readonly ask: string | null;
  readonly turns: number;
}

/**
 * 이 앱을 거쳐 맡긴 세션의 장부 (A2, docs/허브.md 5v). 여기 적힌 세션만 사람의 도구에 보인다.
 * 내용은 적지 않는다: 제목 · 폴더 · 브랜치뿐. 다른 서버 · 다른 기기로 로그인하면 비운다
 */
export class HandoffBook {
  static readonly MAX = 50;
  private owner = '';
  private entries: readonly HandoffEntry[] = [];

  constructor(private readonly file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as {
        owner?: unknown;
        entries?: HandoffEntry[];
      };
      if (typeof raw.owner === 'string' && Array.isArray(raw.entries)) {
        this.owner = raw.owner;
        this.entries = raw.entries;
      }
    } catch {
      // 없거나 깨졌으면 빈 장부
    }
  }

  /** 붙은 서버 · 기기. 바뀌었으면 비운다 */
  use(owner: string): void {
    if (this.owner === owner) return;
    this.owner = owner;
    this.write([]);
  }

  clear(): void {
    this.owner = '';
    this.entries = [];
    rmSync(this.file, { force: true });
  }

  get(chatId: string): HandoffEntry | null {
    return this.entries.find((e) => e.chatId === chatId) ?? null;
  }

  /** 최근에 맡긴 것부터 */
  get list(): readonly HandoffEntry[] {
    return this.entries;
  }

  add(entry: HandoffEntry): void {
    if (this.get(entry.chatId)) return;
    this.write([entry, ...this.entries].slice(0, HandoffBook.MAX));
  }

  /** 이 도구가 이 폴더(나 그 위 · 아래)에서 맡긴 것 */
  near(tool: Tool, cwd: string | null): readonly HandoffEntry[] {
    return this.entries.filter((e) => e.tool === tool && HandoffBook.related(e.cwd, cwd));
  }

  /** 아직 알리지 않은 소식인가: 끝남 · 실패 · 사람을 기다림 */
  static news(entry: HandoffEntry, now: HandoffState): boolean {
    if (now.state === 'working' || now.state === 'routing') return false;
    return entry.told !== HandoffBook.mark(now);
  }

  tell(states: readonly HandoffState[]): void {
    const now = new Map(states.map((s) => [s.chat_id, HandoffBook.mark(s)]));
    if (!this.entries.some((e) => now.has(e.chatId) && now.get(e.chatId) !== e.told)) return;
    this.write(this.entries.map((e) => ({ ...e, told: now.get(e.chatId) ?? e.told })));
  }

  private static mark({ state, turns, ask }: HandoffState): string {
    return `${turns}:${state}:${ask ? 'ask' : ''}`;
  }

  private static related(a: string | null, b: string | null): boolean {
    if (a === null || b === null) return a === b;
    const [x, y] = [HandoffBook.flat(a), HandoffBook.flat(b)];
    return x.startsWith(y) || y.startsWith(x);
  }

  private static flat(path: string): string {
    const flat = `${path.normalize('NFC').replaceAll('\\', '/').replace(/\/+$/, '')}/`;
    return process.platform === 'linux' ? flat : flat.toLowerCase();
  }

  private write(entries: readonly HandoffEntry[]): void {
    this.entries = entries;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ owner: this.owner, entries }), {
      mode: 0o600,
    });
    renameSync(`${this.file}.tmp`, this.file);
  }
}
