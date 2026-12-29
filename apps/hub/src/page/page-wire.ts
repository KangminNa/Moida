// Chrome과의 연결 하나 (docs/허브.md 8n장): Chrome DevTools Protocol을 웹소켓 하나로. 탭마다 session으로 나눈다

type Json = Readonly<Record<string, unknown>>;
type Heard = (method: string, params: Json) => void;

/** 연결이나 탭이 사라졌다. 페이지가 거절한 것(그 요소가 없음 등)과 다르다 */
export class PageLost extends Error {}

interface Pending {
  readonly done: (result: Json) => void;
  readonly fail: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
  readonly session: string | undefined;
}

/** 답을 기다리는 시간. 멈춘 페이지에서 끝없이 기다리지 않는다 */
const ANSWER_MS = 10_000;

export class PageWire {
  private next = 0;
  private readonly waiting = new Map<number, Pending>();
  private readonly listeners = new Map<string, Heard>();
  private over = false;

  private constructor(
    private readonly socket: WebSocket,
    private readonly gone: () => void,
    private readonly answerMs: number,
  ) {
    socket.onmessage = (e) => this.take(String(e.data));
    socket.onclose = () => this.end();
    socket.onerror = () => this.end();
  }

  /** 붙는다. Chrome이 그 사람에게 물어 허용을 누를 때까지 열리지 않는다. 거절 · 시간이 지남은 null */
  static open(
    address: string,
    ms: number,
    gone: () => void,
    answerMs = ANSWER_MS,
  ): Promise<PageWire | null> {
    return new Promise((resolve) => {
      const socket = new WebSocket(address);
      const no = () => {
        clearTimeout(timer);
        // 닫으면 오류 소식이 다시 온다: 먼저 귀를 떼고 닫는다
        socket.onopen = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
        resolve(null);
      };
      const timer = setTimeout(no, ms);
      socket.onerror = no;
      socket.onclose = no;
      socket.onopen = () => {
        clearTimeout(timer);
        resolve(new PageWire(socket, gone, answerMs));
      };
    });
  }

  get closed(): boolean {
    return this.over;
  }

  send<T = Json>(method: string, params: Json = {}, session?: string): Promise<T> {
    if (this.over) return Promise.reject(new PageLost('Chrome과의 연결이 끊겼어요'));
    const id = ++this.next;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new PageLost('페이지가 답하지 않아요'));
      }, this.answerMs);
      const done = (result: Json) => resolve(result as T);
      this.waiting.set(id, { done, fail: reject, timer, session });
      this.socket.send(JSON.stringify({ id, method, params, sessionId: session }));
    });
  }

  /** 탭 하나의 소식을 듣는다. 돌려준 함수로 그만둔다 */
  listen(session: string, heard: Heard): () => void {
    this.listeners.set(session, heard);
    return () => this.listeners.delete(session);
  }

  close(): void {
    this.socket.close();
    this.end();
  }

  private take(line: string): void {
    const msg = JSON.parse(line) as {
      id?: number;
      result?: Json;
      error?: { message?: string };
      method?: string;
      params?: Json;
      sessionId?: string;
    };
    if (msg.id === undefined) {
      if (msg.method === 'Target.detachedFromTarget') this.drop(String(msg.params?.sessionId));
      else if (msg.method && msg.sessionId)
        this.listeners.get(msg.sessionId)?.(msg.method, msg.params ?? {});
      return;
    }
    const one = this.waiting.get(msg.id);
    if (!one) return;
    this.waiting.delete(msg.id);
    clearTimeout(one.timer);
    if (msg.error) one.fail(new Error(msg.error.message ?? '페이지가 거절했어요'));
    else one.done(msg.result ?? {});
  }

  /** 탭이 닫혔다: 그 탭의 답은 오지 않는다 */
  private drop(session: string): void {
    this.listeners.delete(session);
    for (const [id, one] of this.waiting) if (one.session === session) this.lose(id, one);
  }

  private end(): void {
    if (this.over) return;
    this.over = true;
    for (const [id, one] of this.waiting) this.lose(id, one);
    this.gone();
  }

  private lose(id: number, one: Pending): void {
    this.waiting.delete(id);
    clearTimeout(one.timer);
    one.fail(new PageLost('탭이나 Chrome과의 연결이 끊겼어요'));
  }
}
