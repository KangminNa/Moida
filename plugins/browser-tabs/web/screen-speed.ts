// 서버 브라우저 화면의 반응 속도 재기 (2026-11-29 "서버 브라우저 반응이 너무 느린데"): 무엇이 느린지 먼저 본다.
// 시간은 모두 이 브라우저의 시계로만 잰다 (서버 · Chrome의 시계와 맞추지 않는다). 서버가 알려 주는 것은 그쪽 안의 길이뿐이다.
//   반응: 누르거나 친 때 → 그다음 새 그림이 온 때 (보내기 · Chrome이 그리기 · 그림이 오기까지 모두)
//   초당 그림: 최근 2초에 받은 그림 수
//   서버 대기 (heldMs): 서버가 Chrome에서 그림을 받고 내보내기까지, Chrome→서버 (chromeMs): Chrome이 그리고 서버가 받기까지
//   그리기: 그림이 온 때 → 화면에 그려진 때 (JPEG 풀기)
//   건너뜀: 연결이 느려 서버가 버린 그림 수 (밀린 그림 대신 가장 새 그림)

/** 그림 하나와 함께 온 재기 칸 (긴 물음으로 온 그림은 없다) */
export type FrameTiming = { heldMs?: number; chromeMs?: number | null; skipped?: number };

export type SpeedView = {
  /** 마지막 반응 (ms). 아직 없으면 null */
  reaction: number | null;
  perSecond: number;
  heldMs: number | null;
  chromeMs: number | null;
  drawMs: number | null;
  skipped: number;
  kb: number;
};

export class ScreenSpeed {
  /** 누른 뒤 이만큼 안에 새 그림이 오지 않으면 (화면이 바뀌지 않는 동작) 반응으로 치지 않는다 */
  private static readonly REACTION_MAX_MS = 3_000;
  private static readonly WINDOW_MS = 2_000;
  private pressedAt: number | null = null;
  private arrivedAt: number | null = null;
  private readonly arrivals: number[] = [];
  private view: SpeedView = {
    reaction: null,
    perSecond: 0,
    heldMs: null,
    chromeMs: null,
    drawMs: null,
    skipped: 0,
    kb: 0,
  };

  /** 누름 · 글자 · 키처럼 화면이 바뀔 동작을 보냈다 */
  pressed(): void {
    this.pressedAt = performance.now();
  }

  /** 새 그림이 왔다 (image: base64 글자) */
  frame(image: string, timing: FrameTiming): SpeedView {
    const now = performance.now();
    this.arrivedAt = now;
    let reaction = this.view.reaction;
    if (this.pressedAt !== null) {
      const took = now - this.pressedAt;
      if (took <= ScreenSpeed.REACTION_MAX_MS) reaction = Math.round(took);
      this.pressedAt = null;
    }
    this.arrivals.push(now);
    while ((this.arrivals[0] ?? now) < now - ScreenSpeed.WINDOW_MS) this.arrivals.shift();
    this.view = {
      ...this.view,
      reaction,
      perSecond: Math.round(this.arrivals.length / (ScreenSpeed.WINDOW_MS / 1000)),
      heldMs: timing.heldMs ?? null,
      chromeMs: timing.chromeMs ?? null,
      skipped: this.view.skipped + (timing.skipped ?? 0),
      kb: Math.round((image.length * 3) / 4 / 1024),
    };
    return this.view;
  }

  /** 받은 그림이 화면에 그려졌다 */
  drawn(): SpeedView {
    if (this.arrivedAt === null) return this.view;
    this.view = { ...this.view, drawMs: Math.round(performance.now() - this.arrivedAt) };
    this.arrivedAt = null;
    return this.view;
  }
}
