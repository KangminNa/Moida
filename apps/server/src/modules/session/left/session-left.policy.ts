import type { NoteEndedHow } from '../session.tables';
import { type LeftTurn, SessionLeftAskPolicy } from './session-left-ask.policy';

/** 모델의 답 한 줄: 몇 번째 일(0부터)이 어느 회차에서 어떻게 끝났나 */
export interface LeftFound {
  readonly at: number;
  readonly how: NoteEndedHow;
  readonly turn: number;
  /** 그 회차에서 그대로 옮긴 말 */
  readonly quote: string;
}

// 남은 일을 끝난 것으로 봐도 되는가 (docs/세션.md 13c장). 모델의 답은 믿지 않는다: 그 일보다 뒤의 회차이고,
// 옮겨 적은 말이 정말 그 회차에 있어야 한다. 뜻이 맞는지까지는 보지 못해, 끈 줄은 근거와 함께 보이고 사람이 다시 켠다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 규칙 한 곳
export class SessionLeftPolicy {
  private static readonly QUOTE_MIN = 6;

  static proven(found: LeftFound, leftAt: Date, turns: readonly LeftTurn[]): boolean {
    const turn = turns.find((t) => t.n === found.turn);
    if (!turn || turn.at <= leftAt) return false;
    const quote = SessionLeftPolicy.plain(found.quote);
    return (
      quote.length >= SessionLeftPolicy.QUOTE_MIN &&
      SessionLeftPolicy.plain(SessionLeftAskPolicy.source(turn)).includes(quote)
    );
  }

  /** 띄어쓰기 · 꾸밈 기호를 뺀 글 */
  private static plain(text: string): string {
    return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  }
}
