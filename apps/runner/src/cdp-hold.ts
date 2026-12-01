// 내가 하기 (2026-12-01, 사용자 승인): 관리자가 대화 옆 칸에서 [내가 하기]를 누르면 그 일의 브라우저를 사람이 쥔다.
// 러너는 browser_job_live의 답(held · hold_until)을 보고 이 일의 CDP 관문(CdpGate)에서 AI(Playwright)의 명령을 붙잡는다.
//   쥔 동안: 페이지를 움직이거나 읽는 명령(ACTS · READS)은 보내지 않고 모아 둔다. AI의 도구 호출은 답을 기다린다.
//            그 밖의 명령(새 탭을 깨우는 runIfWaitingForDebugger · enable 같은 준비)은 그대로 보낸다: 사람이 연 탭이 멈추지 않게
//   풀리면(AI에게 넘기기 · 기한): 모아 둔 읽기는 보내고, 모아 둔 움직임은 보내지 않고 NOTE로 답한다 (사람이 바꾼 화면에 옛 클릭을 하지 않게).
//            모아 둔 움직임이 없었으면 풀린 뒤 첫 움직임 하나를 NOTE로 답한다: AI가 페이지를 다시 읽고 이어 가게
// 입출력 없이 메시지만 본다 (관문의 연결마다 같은 CdpHold 하나를 함께 쓴다)

type Message = { id?: number; method?: string; sessionId?: string };

export class CdpHold {
  /** 풀린 뒤 AI에게 돌려주는 말 (Playwright의 도구 결과에 오류로 보인다) */
  static readonly NOTE =
    '사람이 화면을 직접 다뤘어요. 페이지를 다시 읽고(snapshot) 지금 화면에서 이어 가요';
  /** 쥔 동안 붙잡는 움직임: 풀린 뒤에는 보내지 않는다 */
  private static readonly ACTS = [
    'Input.',
    'Page.navigate',
    'Page.reload',
    'Page.bringToFront',
    'Target.createTarget',
    'Target.closeTarget',
    'Target.activateTarget',
    'DOM.setFileInputFiles',
    'DOM.focus',
  ];
  /** 쥔 동안 붙잡는 읽기: 풀리면 보낸다 */
  private static readonly READS = ['Runtime.evaluate', 'Runtime.callFunctionOn', 'DOM.'];

  /** 사람이 쥔 때가 끝나는 시각 (ms). null이면 쥐지 않았다 */
  private until: number | null = null;
  /** 쥐었다가 풀렸고, 아직 AI에게 알리지 않았다 */
  private operated = false;
  private readonly waiting: { text: string; send: (relay: HoldRelay) => void }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** 지금 쥐고 있는가 */
  held(now = Date.now()): boolean {
    return this.until !== null && this.until > now;
  }

  /** 서버가 알린 쥔 때 (null이면 넘겨줌). 풀리면 모아 둔 명령을 정리한다. 바뀌었으면 true */
  set(until: number | null, now = Date.now()): boolean {
    const was = this.held(now);
    this.until = until !== null && until > now ? until : null;
    const is = this.held(now);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (is && this.until !== null) {
      const timer = setTimeout(() => this.set(null), this.until - now);
      timer.unref?.();
      this.timer = timer;
    }
    if (was && !is) this.release();
    return was !== is;
  }

  /**
   * AI(Playwright)가 보낸 명령 하나: 보낼지(pass) · 모아 둘지(held, 풀릴 때 send가 불린다) · 바로 답할지(answer).
   * 모양을 모르는 글은 보낸다 (관문의 거르기가 따로 본다)
   */
  take(text: string, send: (relay: HoldRelay) => void, now = Date.now()): HoldRelay | null {
    const message = CdpHold.parse(text);
    if (!message) return HoldRelay.pass(text);
    const kind = CdpHold.kindOf(message.method ?? '');
    if (this.held(now) && kind !== null) {
      this.waiting.push({ text, send });
      return null;
    }
    if (this.operated && kind === 'act') {
      this.operated = false;
      return HoldRelay.answer(message);
    }
    return HoldRelay.pass(text);
  }

  /** 관문을 닫을 때: 모아 둔 것은 버린다 (연결이 끊긴다) */
  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.waiting.splice(0);
  }

  private release(): void {
    this.operated = true;
    for (const { text, send } of this.waiting.splice(0)) {
      const message = CdpHold.parse(text);
      if (message && CdpHold.kindOf(message.method ?? '') === 'act') {
        this.operated = false;
        send(HoldRelay.answer(message));
      } else send(HoldRelay.pass(text));
    }
  }

  private static kindOf(method: string): 'act' | 'read' | null {
    if (CdpHold.ACTS.some((m) => (m.endsWith('.') ? method.startsWith(m) : method === m)))
      return 'act';
    if (CdpHold.READS.some((m) => (m.endsWith('.') ? method.startsWith(m) : method === m)))
      return 'read';
    return null;
  }

  private static parse(text: string): Message | null {
    try {
      const message = JSON.parse(text) as Message;
      return typeof message.id === 'number' && typeof message.method === 'string' ? message : null;
    } catch {
      return null;
    }
  }
}

/** 붙잡기의 결정: 위로 보낼 글(up) 또는 아래(AI)로 바로 줄 답(down) */
export class HoldRelay {
  private constructor(
    readonly up: string | null,
    readonly down: string | null,
  ) {}

  static pass(text: string): HoldRelay {
    return new HoldRelay(text, null);
  }

  /** 보내지 않고 NOTE로 답한다 */
  static answer(message: Message): HoldRelay {
    return new HoldRelay(
      null,
      JSON.stringify({
        id: message.id,
        error: { code: -32000, message: CdpHold.NOTE },
        ...(message.sessionId ? { sessionId: message.sessionId } : {}),
      }),
    );
  }
}
