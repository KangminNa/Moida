import type { TalkContent } from '../claude-talk';
import type { Found } from './api-learn';
import { fill } from './api-plan';

// 저장하기 전의 두 번째 검사 (docs/허브.md 8o장): 규칙(api-verdict)이 놓친 "바꾸는 요청"을 작은 모델이 따로 본다.
// 이 컴퓨터 사람의 claude로 묻고, 답이 없거나 모르겠다면 저장하지 않는다

export interface JudgeTalk {
  ask(content: TalkContent, signal: AbortSignal): Promise<string | null>;
  close(): void;
}

const ASK_MS = 60_000;
const ANSWER_MAX = 600;

export class ApiJudge {
  constructor(private readonly open: () => JudgeTalk) {}

  /** 하나씩 읽기인가. 물어보지 못했으면 null */
  async reads(found: readonly Found[], signal: AbortSignal): Promise<boolean[] | null> {
    const talk = this.open();
    try {
      const said = await talk.ask(
        found.map(ApiJudge.line).join('\n'),
        AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]),
      );
      signal.throwIfAborted();
      return said === null ? null : ApiJudge.read(said, found.length);
    } finally {
      talk.close();
    }
  }

  private static line(one: Found, i: number): string {
    const { ready } = fill(one.plan, one.seen, Date.now());
    const answer = (JSON.stringify(one.answer) ?? '').slice(0, ANSWER_MAX);
    const { method, url, body } = ready;
    return JSON.stringify({ n: i + 1, method, url, body: body?.slice(0, 1500) ?? null, answer });
  }

  /** {"1":"read","2":"change"}. read라고 또렷이 적힌 것만 읽기다 */
  private static read(said: string, count: number): boolean[] | null {
    const text = /\{[^{}]*\}/.exec(said)?.[0];
    if (!text) return null;
    try {
      const out = JSON.parse(text) as Record<string, unknown>;
      return Array.from({ length: count }, (_, i) => out[String(i + 1)] === 'read');
    } catch {
      return null;
    }
  }
}
