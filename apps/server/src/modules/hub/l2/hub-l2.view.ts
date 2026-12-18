// 서버의 빠른 모델 (T2 2026-12-18)의 도구 답. 표 행이 아니라 서버 메모리(HubL2Board)의 물음이다

/** hub_l2_take: 꺼낸 물음들 (ask는 허브가 보낸 JSON 글) */
export class HubL2TakeView {
  constructor(private readonly asks: readonly { id: string; ask: string }[]) {}

  toJSON() {
    return { asks: this.asks.map((a) => ({ id: a.id, ask: a.ask })) };
  }
}

/** hub_l2_answer: 허브에 넘겼는가 (시간이 지난 물음이면 false) */
export class HubL2AnswerView {
  constructor(private readonly delivered: boolean) {}

  toJSON() {
    return { delivered: this.delivered };
  }
}
