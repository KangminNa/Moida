/** 고를 것이 없는 까닭 (작업 토큰): 점수로만 고르기로 둠 · 짧은 승인 · 세션이 없음 */
export type CardsSkip = 'off' | 'approval' | 'empty';

/** session_cards의 답 (C5a): 빠른 모델이 읽는 목록 글과, 글의 번호가 가리키는 것 */
export class SessionCardsView {
  constructor(
    /** 지금 ("2026-12-22 (화) 08:50"). "어제" 같은 말을 모델이 읽을 때 */
    private readonly now: string,
    private readonly text: string,
    private readonly refs: readonly { ref: string; sessionId: string; n: number | null }[],
    /** 목록에 싣지 못한 옛 세션 수 */
    private readonly left: number,
    private readonly skip: CardsSkip | null,
  ) {}

  toJSON() {
    return {
      now: this.now,
      text: this.text,
      refs: this.refs.map((r) => ({ ref: r.ref, sessionId: r.sessionId, n: r.n })),
      left: this.left,
      skip: this.skip,
    };
  }
}
