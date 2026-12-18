import { type L2, type L2Answer, type L2Ask, readAnswer } from './l2';

/** 서버로 물음을 보내는 길 (HubLink) */
export interface L2Port {
  readonly connected: boolean;
  /** l2.ask를 보내고 그 봉투 id. 연결이 없으면 null */
  askL2(ask: L2Ask): string | null;
}

/** 이 컴퓨터의 claude가 없을 때 서버에게 묻는 빠른 모델 (T2 2026-12-18, docs/허브.md 4b장).
 * l2.ask를 보내면 서버 러너가 Haiku로 풀어 l2.answer {re, text | error}로 돌려준다. 열쇠는 이 컴퓨터에 내려오지 않는다 */
export class ServerL2 implements L2 {
  /** 서버가 1분을 기다리고 timeout으로 답한다. 그보다 조금 더 */
  static readonly WAIT_MS = 70_000;
  /** 허브가 서버의 빠른 모델을 쓴다고 알리는 이름 (서버 ScriptGate.SERVER_L2) */
  static readonly MODEL = 'server';
  private static readonly WHY: Readonly<Record<string, string>> = {
    no_server: '서버의 빠른 모델이 꺼져 있어요 (서버 러너)',
    busy: '서버의 빠른 모델에 물음이 밀려 있어요',
    rate: '1분에 물을 수 있는 수를 넘었어요',
    timeout: '서버의 빠른 모델이 1분 안에 답하지 못했어요',
  };
  private port: L2Port | null = null;
  private readonly waiting = new Map<string, (body: { text?: string; error?: string }) => void>();

  readonly model = ServerL2.MODEL;

  get ready(): boolean {
    return this.port !== null;
  }

  attach(port: L2Port | null): void {
    this.port = port;
  }

  /** 서버의 l2.answer */
  answered(re: string, body: { text?: unknown; error?: unknown }): void {
    const done = this.waiting.get(re);
    if (!done) return;
    this.waiting.delete(re);
    done({
      ...(typeof body.text === 'string' ? { text: body.text } : {}),
      ...(typeof body.error === 'string' ? { error: body.error } : {}),
    });
  }

  async next(ask: L2Ask, signal: AbortSignal): Promise<L2Answer> {
    const id = this.port?.connected ? this.port.askL2(ask) : null;
    if (id === null) return { steps: [], done: false, stuck: '서버에 연결되어 있지 않아요' };
    const body = await new Promise<{ text?: string; error?: string }>((resolve) => {
      const finish = (b: { text?: string; error?: string }) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(b);
      };
      const timer = setTimeout(() => finish({ error: 'timeout' }), ServerL2.WAIT_MS);
      timer.unref?.();
      this.waiting.set(id, finish);
      signal.addEventListener('abort', () => finish({ error: 'stopped' }), { once: true });
    });
    if (body.text !== undefined) return readAnswer(body.text);
    const why =
      ServerL2.WHY[body.error ?? ''] ?? `서버의 빠른 모델이 답하지 못했어요 (${body.error})`;
    return { steps: [], done: false, stuck: why };
  }
}

/** 이 컴퓨터의 claude가 떠 있으면 그것, 아니면 서버 (T2) */
export class PreferLocalL2 implements L2 {
  constructor(
    private readonly local: L2,
    private readonly server: ServerL2,
  ) {}

  get ready(): boolean {
    return this.local.ready || this.server.ready;
  }

  get model(): string | null {
    if (this.local.ready) return this.local.model;
    return this.server.ready ? this.server.model : null;
  }

  next(ask: L2Ask, signal: AbortSignal): Promise<L2Answer> {
    return (this.local.ready ? this.local : this.server).next(ask, signal);
  }
}
