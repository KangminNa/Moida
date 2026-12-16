// S1b 응답 모양. 올린 기기(sessions 권한)가 본다

/** session_push의 답: 받은 끝(다음 조각은 여기서 시작) · 이번에 더한 정리본 줄 수 · 이미 받은 조각이었는가 */
export class SessionPushView {
  constructor(
    private readonly sessionId: string,
    private readonly toByte: number,
    private readonly added: number,
    private readonly duplicate: boolean,
  ) {}

  static restore(raw: Readonly<Record<string, unknown>>): SessionPushView {
    return new SessionPushView(
      String(raw.sessionId),
      Number(raw.toByte),
      Number(raw.added),
      raw.duplicate === true,
    );
  }

  toJSON() {
    return {
      sessionId: this.sessionId,
      toByte: this.toByte,
      added: this.added,
      duplicate: this.duplicate,
    };
  }
}
