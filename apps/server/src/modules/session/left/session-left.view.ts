/** MCP session_left_take의 답: 모델에게 줄 글 하나. 없으면 null */
export class SessionLeftTakeView {
  constructor(private readonly item: { readonly id: string; readonly ask: string } | null) {}

  toJSON() {
    return { item: this.item };
  }
}

/** MCP session_left_answer의 답: 끈 남은 일 · 근거가 맞지 않아 버린 답 */
export class SessionLeftAnswerView {
  constructor(
    private readonly ended: number,
    private readonly refused: number,
  ) {}

  toJSON() {
    return { ended: this.ended, refused: this.refused };
  }
}
