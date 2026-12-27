import type { Envelope, UpType } from '../protocol';
import type { SiteFlow } from './site-flow';

// 확인하는 사이트의 모습을 서버에 알리고, 저장이면 받았다는 답(flow.set)이나 거절(error)을 기다린다 (docs/허브.md 8p장)

/** 서버로 가는 길 (HubLink). 붙어 있지 않으면 null */
export type FlowSend = (type: UpType, data: Readonly<Record<string, unknown>>) => string | null;
/** saved 세션에서 켬 · 바꿈, switched 앱에서 켜고 끔, gone 지움, status 모습만 */
export type FlowWhy = 'saved' | 'switched' | 'status' | 'gone';
export type FlowAnswer = 'ok' | { readonly code: string; readonly message: string };

const ACK_MS = 10_000;
const OFFLINE = { code: 'offline', message: '서버와 끊겨 있어요. 붙은 뒤에 다시' };

export class FlowPost {
  private readonly acks = new Map<
    string,
    { readonly sent: string; readonly done: (answer: FlowAnswer) => void }
  >();

  constructor(
    private readonly send: FlowSend,
    private readonly ackMs = ACK_MS,
  ) {}

  state(flow: SiteFlow, why: FlowWhy): Promise<FlowAnswer> {
    const { id, taskId, site, name, api, key, minutes, instruction, on } = flow.saved;
    const gone = why === 'gone';
    const sent = this.send('flow.state', {
      flowId: id,
      taskId,
      site,
      name,
      api,
      key,
      everyMinutes: minutes,
      instruction,
      why: gone ? 'switched' : why,
      on: on && !gone,
      state: gone ? 'gone' : flow.state,
      reason: flow.reason,
    });
    if (sent === null) return Promise.resolve(OFFLINE);
    if (why !== 'saved') return Promise.resolve('ok');
    return new Promise((resolve) => {
      const timer = setTimeout(() => done(OFFLINE), this.ackMs);
      const done = (answer: FlowAnswer) => {
        clearTimeout(timer);
        this.acks.delete(id);
        resolve(answer);
      };
      this.acks.set(id, { sent, done });
    });
  }

  fresh(flowId: string, batch: string, count: number, missed: boolean): boolean {
    return this.send('flow.new', { flowId, batch, count, missed }) !== null;
  }

  /** 저장의 답이면 true */
  set(id: string, state: 'on' | 'off' | 'gone'): boolean {
    const ack = this.acks.get(id);
    ack?.done(
      state === 'on' ? 'ok' : { code: 'refused', message: '서버가 받지 않았어요. 다시 켜요' },
    );
    return ack !== undefined;
  }

  /** 저장을 거절한 것이면 true */
  refused({ data }: Envelope): boolean {
    const ack = [...this.acks.values()].find((a) => a.sent === data.re);
    const message = (data.message as string | undefined) ?? '서버가 받지 않았어요';
    ack?.done({ code: data.code as string, message });
    return ack !== undefined;
  }
}
