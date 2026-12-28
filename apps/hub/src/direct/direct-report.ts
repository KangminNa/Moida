import type { UpType } from '../protocol';
import type { DirectShared } from './direct-sessions';

/** 서버로 보내기 (HubLink). 연결이 없으면 null */
export type DirectSend = (type: UpType, data: Readonly<Record<string, unknown>>) => string | null;

// 직접 연 세션의 지금 목록을 서버에 알린다 (docs/허브.md 5p-4). 서버는 메모리에만 두고 콘솔에 보인다.
// 늘 목록 전체를 보내므로 하나를 놓쳐도 다음 것이 맞춘다. 끊겨 있으면 보내지 않고 다시 붙을 때 지금 것을 보낸다
export class DirectReport {
  /** 자주 바뀌면 이만큼 모아 한 번 */
  static readonly GAP_MS = 1500;
  private static readonly NONE = '[]';
  private items: readonly DirectShared[] = [];
  private send: DirectSend | null = null;
  /** 이 연결로 마지막에 보낸 것. 새 연결이면 서버에는 아무것도 없다 */
  private sent = DirectReport.NONE;
  /** 이미 알린 물음 (세션과 그때) */
  private asked: ReadonlySet<string> = new Set();
  private timer: NodeJS.Timeout | null = null;

  put(items: readonly DirectShared[]): void {
    this.items = items;
    if (!this.send) return;
    // 사람을 기다리는 것과 다 치운 것은 바로
    if (items.length === 0 || DirectReport.asks(items).some((a) => !this.asked.has(a))) {
      this.flush();
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), DirectReport.GAP_MS);
    this.timer.unref?.();
  }

  /** 서버에 (다시) 붙었다 */
  joined(send: DirectSend): void {
    this.send = send;
    this.sent = DirectReport.NONE;
    this.flush();
  }

  /** 서버가 종류를 모르는 메시지가 있다고 답했다 (옛 서버): 다시 붙을 때까지 보내지 않는다 */
  refused(): void {
    if (this.sent !== DirectReport.NONE) this.send = null;
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const text = JSON.stringify(this.items);
    if (!this.send || text === this.sent) return;
    if (this.send('direct.state', { items: this.items }) === null) return;
    this.sent = text;
    this.asked = new Set(DirectReport.asks(this.items));
  }

  private static asks(items: readonly DirectShared[]): string[] {
    return items.filter((i) => i.state === 'wait').map((i) => `${i.tool}:${i.session}:${i.at}`);
  }
}
