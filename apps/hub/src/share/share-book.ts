import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { PushCaller, PushReply } from '@moida/transcript';
import type { ShareLast } from './context-maker';

/** 서버의 session_shared가 준 붙인 질문 하나 (이 컴퓨터가 붙인 것만) */
export interface SharedItem {
  readonly planId: string;
  readonly at: string;
  readonly tool: string;
  readonly request: string;
  readonly picks: readonly {
    readonly sessionId: string;
    readonly n: number;
    readonly title: string | null;
    readonly ask: string | null;
    readonly at: string | null;
    readonly mark: 'misfit' | 'withhold' | null;
  }[];
}

/** 붙인 회차 하나를 고치기: 이 질문에 안 맞음 · 이 세션은 다시 보내지 않기 */
export interface ShareMark {
  readonly planId: string;
  readonly sessionId: string;
  readonly n: number;
  readonly mark: 'misfit' | 'withhold';
}

export interface BookView {
  /** 30일 동안 (이 컴퓨터가 센 것). ms는 고르는 데 걸린 가운데값, 건너뛴 것은 빼고 */
  readonly counts: {
    readonly attached: number;
    readonly none: number;
    readonly late: number;
    readonly ms: number | null;
  };
  /** 최근에 붙인 것. 아직 못 받았거나 서버가 옛 판이면 null (목록만 감춘다) */
  readonly items: readonly SharedItem[] | null;
  readonly error: string | null;
}

type Entry = Pick<ShareLast, 'at' | 'result' | 'ms'>;

/**
 * 붙인 것의 기록 (F3, docs/세션.md 11장). 무엇을 붙였는지는 서버의 계획이 원본이라 읽어 오기만 하고,
 * 서버가 모르는 것(없음 · 건너뜀 · 걸린 시간)만 이 컴퓨터에 센다. 질문 · 세션의 글은 파일에 남기지 않는다.
 * 여기가 실패해도 붙이기는 그대로 된다
 */
export class ShareBook {
  static readonly DAYS = 30;
  private static readonly MAX = 2_000;
  private entries: Entry[];
  private items: readonly SharedItem[] | null = null;
  private error: string | null = null;
  /** 로그아웃 · 새 요청 뒤에 늦게 온 답은 버린다 */
  private turn = 0;

  constructor(
    private readonly file: string,
    private readonly server: PushCaller,
    private readonly now: () => number = Date.now,
  ) {
    this.entries = this.read();
  }

  /** 첫 질문 하나의 결과를 센다 */
  add({ at, result, ms }: ShareLast): void {
    this.entries = [...this.kept(), { at, result, ms }].slice(-ShareBook.MAX);
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.entries), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch {
      // 세기만 못 한 것이다. 붙이기는 이어 간다
    }
  }

  /** 서버의 목록을 다시 받는다. 못 받으면 있던 것을 그대로 둔다 */
  async refresh(): Promise<void> {
    const turn = ++this.turn;
    try {
      const got = await this.server.call('session_shared', {});
      if (turn === this.turn) this.take(got);
    } catch {
      // 옛 서버 · 끊긴 망: 목록이 없는 채로 붙이기만 한다
    }
  }

  /** 사람이 누른 고치기. 답은 고친 뒤의 목록이다 */
  async mark(at: ShareMark): Promise<void> {
    const turn = ++this.turn;
    this.error = null;
    let failed = '고치지 못했어요. 다시 눌러 주세요';
    try {
      const got = await this.server.call('session_share_mark', {
        request_id: randomUUID(),
        plan_id: at.planId,
        session_id: at.sessionId,
        n: at.n,
        mark: at.mark,
      });
      if (turn !== this.turn || this.take(got)) return;
      if ('refused' in got && got.refused.message) failed = got.refused.message;
    } catch {}
    if (turn === this.turn) this.error = failed;
  }

  clear(): void {
    this.turn++;
    this.entries = [];
    this.items = null;
    this.error = null;
    rmSync(this.file, { force: true });
  }

  view(): BookView {
    const kept = this.kept();
    const count = (result: Entry['result']) => kept.filter((e) => e.result === result).length;
    const times = kept
      .filter((e) => e.result !== 'late')
      .map((e) => e.ms)
      .sort((a, b) => a - b);
    return {
      counts: {
        attached: count('attached'),
        none: count('none'),
        late: count('late'),
        ms: times[Math.floor(times.length / 2)] ?? null,
      },
      items: this.items,
      error: this.error,
    };
  }

  private take(got: PushReply): boolean {
    const items = 'value' in got ? (got.value as { items?: unknown }).items : null;
    if (!Array.isArray(items)) return false;
    this.items = items as SharedItem[];
    return true;
  }

  private kept(): Entry[] {
    const since = this.now() - ShareBook.DAYS * 86_400_000;
    return this.entries.filter((e) => Date.parse(e.at) >= since);
  }

  private read(): Entry[] {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as unknown;
      return Array.isArray(raw)
        ? raw.filter((e): e is Entry => typeof e?.at === 'string' && typeof e?.ms === 'number')
        : [];
    } catch {
      return [];
    }
  }
}
