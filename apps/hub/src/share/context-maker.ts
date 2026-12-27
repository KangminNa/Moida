import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Tool } from '@moida/transcript';
import { PastHint } from './past-hint';
import type { ContextAsk } from './share-window';

/** 마지막으로 붙인 결과 (세션 탭의 한 줄). late: 늦었거나 고르지 못해 붙이지 않음 */
export interface ShareLast {
  readonly at: string;
  readonly tool: Tool;
  readonly result: 'attached' | 'none' | 'late';
  /** 고르는 데 걸린 시간 */
  readonly ms: number;
}

/** 앱 안의 러너에 부탁할 것 (러너의 ContextDesk와 같은 모양) */
export interface RunnerAsk {
  readonly request: string;
  readonly client: string;
  readonly cwd: string | null;
  readonly token: string;
  readonly ms: number;
}

export interface RunnerAnswer {
  readonly state: 'attached' | 'none' | 'failed';
  readonly text: string;
}

export interface ContextParts {
  /** 이 도구에 붙이기로 켜 두었는가 */
  readonly on: (tool: Tool) => boolean;
  /** 모으지 않을 폴더인가 (O5a): 거기서 한 질문은 서버로 보내지 않는다 */
  readonly skips: (cwd: string | null) => boolean;
  /** 방금 바뀐 세션을 서버로 (저절로 모으기를 켜 둔 때만) */
  readonly push: () => Promise<unknown>;
  /** 지난 세션 읽기 기기의 토큰 */
  readonly token: () => Promise<string>;
  readonly runner: (ask: RunnerAsk) => Promise<RunnerAnswer>;
  /** 이 폴더에서 지킬 규칙의 글 (되풀이된 지적, docs/세션.md 12장). 없으면 빈 글 */
  readonly rules: (cwd: string | null) => Promise<string>;
  readonly done: (last: ShareLast) => void;
  /** 이 도구에 지난 세션 찾기 MCP가 들어 있는가 (F2) */
  readonly past: (tool: Tool) => boolean;
}

/**
 * 첫 질문에 붙일 글 만들기 (F1, docs/세션.md 11장):
 *   그 세션의 첫 질문인가 → 방금 바뀐 세션 올리기(1.5초까지) → 러너가 고르고 묶기 → 글
 * 그 사이 되풀이된 지적의 규칙을 읽어 앞에 붙인다: 모델을 부르지 않아 고르지 못했을 때도 붙는다 (12장)
 * 고르지 못했거나, 첫 질문이 아니어도 "지난번" 같은 말이면 찾는 도구가 있다는 한 줄만 붙인다 (F2, PastHint)
 * 모두 11.5초 안에 끝내고, 무엇이든 늦거나 실패하면 빈 글이다 (훅은 12초에 스스로 끝난다)
 */
export class ContextMaker {
  static readonly TOTAL_MS = 11_500;
  static readonly PUSH_MS = 1_500;
  static readonly RULES_MS = 3_000;
  /** 첫 질문인지 볼 때 읽는 세션 파일의 줄 수. 그 안에 답이 없으면 첫 질문으로 본다 */
  private static readonly LOOK_LINES = 2_000;
  private static readonly SEEN_MAX = 500;
  /** 이 앱이 본 세션과 안내를 붙인 수 (같은 세션에 두 번 고르지 않는다) */
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly parts: ContextParts,
    private readonly totalMs = ContextMaker.TOTAL_MS,
  ) {}

  async make(ask: ContextAsk): Promise<string> {
    const start = Date.now();
    const until = start + this.totalMs;
    const client = `${ask.tool}:${ask.sessionId}`;
    const prompt = ask.prompt.trim();
    // 빗금 명령은 도구에게 하는 말이다
    if (!this.parts.on(ask.tool) || this.parts.skips(ask.cwd) || !prompt || prompt.startsWith('/'))
      return '';
    const asksPast = PastHint.fits(prompt);
    const first = !this.seen.has(client);
    if (first) this.mark(client);
    if (!first || (await ContextMaker.answered(ask))) return asksPast ? this.hint(ask, client) : '';
    const [got, rules] = await Promise.all([
      ContextMaker.within(this.find(ask, client, until), until - Date.now()),
      ContextMaker.within(this.parts.rules(ask.cwd), ContextMaker.RULES_MS),
    ]);
    const result = got === null || got.state === 'failed' ? 'late' : got.state;
    const now = Date.now();
    this.parts.done({ at: new Date(now).toISOString(), tool: ask.tool, result, ms: now - start });
    const past =
      result === 'attached'
        ? (got?.text ?? '')
        : result === 'late' || asksPast
          ? this.hint(ask, client)
          : '';
    return [rules, past].filter(Boolean).join('\n\n');
  }

  private hint(ask: ContextAsk, client: string): string {
    const given = this.seen.get(client) ?? 0;
    if (given >= PastHint.MAX || !this.parts.past(ask.tool)) return '';
    this.seen.set(client, given + 1);
    return PastHint.line();
  }

  private async find(ask: ContextAsk, client: string, until: number): Promise<RunnerAnswer> {
    const [token] = await Promise.all([
      this.parts.token(),
      ContextMaker.within(this.parts.push(), ContextMaker.PUSH_MS),
    ]);
    return this.parts.runner({
      request: ask.prompt,
      client,
      cwd: ask.cwd,
      token,
      ms: until - Date.now(),
    });
  }

  private mark(client: string): void {
    this.seen.set(client, 0);
    if (this.seen.size <= ContextMaker.SEEN_MAX) return;
    const [oldest] = this.seen.keys();
    if (oldest !== undefined) this.seen.delete(oldest);
  }

  /** 이미 답이 있는 세션인가 (앱을 켜기 전에 하던 것 · 이어 연 것). 파일이 아직 없으면 첫 질문이다 */
  private static async answered(ask: ContextAsk): Promise<boolean> {
    if (!ask.transcript?.endsWith('.jsonl')) return false;
    const input = createReadStream(ask.transcript);
    const lines = createInterface({ input, crlfDelay: Infinity });
    let left = ContextMaker.LOOK_LINES;
    try {
      for await (const line of lines) {
        if (left-- <= 0) return false;
        if (line.includes('"assistant"') && ContextMaker.isAnswer(ask.tool, line)) return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      lines.close();
      input.destroy();
    }
  }

  private static isAnswer(tool: Tool, line: string): boolean {
    try {
      const row = JSON.parse(line) as { type?: unknown; payload?: { role?: unknown } };
      return tool === 'codex' ? row.payload?.role === 'assistant' : row.type === 'assistant';
    } catch {
      return false;
    }
  }

  /** 늦거나 실패하면 null */
  private static async within<T>(work: Promise<T>, ms: number): Promise<T | null> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, ms));
    });
    try {
      return await Promise.race([work.catch(() => null), late]);
    } finally {
      clearTimeout(timer);
    }
  }
}
