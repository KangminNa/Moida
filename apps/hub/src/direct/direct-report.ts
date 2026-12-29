import type { ModaWork } from '../overlap/moda-works';
import type { UpType } from '../protocol';
import type { DirectShared } from './direct-sessions';

/** 서버로 보내기 (HubLink). 보낸 봉투의 id, 연결이 없으면 null */
export type DirectSend = (type: UpType, data: Readonly<Record<string, unknown>>) => string | null;

// 직접 연 세션과 Moda의 코드 작업이 고친 파일(5p-6)의 지금 목록을 서버에 알린다 (docs/허브.md 5p-4). 서버는 메모리에만 두고 콘솔에 보인다.
// 늘 목록 전체를 보내므로 하나를 놓쳐도 다음 것이 맞춘다. 끊겨 있으면 보내지 않고 다시 붙을 때 지금 것을 보낸다.
// works가 있으면 겹친 세션(direct.overlap)을 받을 줄 아는 앱이라는 뜻이라, 붙을 때마다 비어 있어도 한 번 보낸다
export class DirectReport {
  /** 자주 바뀌면 이만큼 모아 한 번 */
  static readonly GAP_MS = 1500;
  private items: readonly DirectShared[] = [];
  private works: readonly ModaWork[] = [];
  private send: DirectSend | null = null;
  /** 이 연결로 마지막에 보낸 것. 새 연결이면 null */
  private sent: string | null = null;
  /** 이미 알린 물음 (세션과 그때) */
  private asked: ReadonlySet<string> = new Set();
  /** 고친 파일을 모르는 옛 서버다: 다시 붙을 때까지 상태만 보낸다 */
  private plain = false;
  /** 고친 파일의 칸을 실어 보낸 봉투들 */
  private rich: string[] = [];
  private timer: NodeJS.Timeout | null = null;

  put(items: readonly DirectShared[], works: readonly ModaWork[] = []): void {
    this.items = items;
    this.works = works;
    if (!this.send) return;
    // 사람을 기다리는 것과 다 치운 것은 바로
    const none = items.length === 0 && works.length === 0;
    if (none || DirectReport.asks(items).some((a) => !this.asked.has(a))) {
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
    this.sent = null;
    this.plain = false;
    this.rich = [];
    this.flush();
  }

  /**
   * 서버가 메시지를 받지 않았다. re가 null이면 종류를 모르는 옛 서버라 다시 붙을 때까지 보내지 않고,
   * 고친 파일을 실은 메시지면 그 칸을 빼고 다시 보낸다. 여기서 맡은 것이면 true
   */
  refused(re: string | null): boolean {
    if (re === null) {
      this.send = null;
      return true;
    }
    if (!this.rich.includes(re)) return false;
    if (this.plain) return true;
    this.plain = true;
    this.sent = null;
    this.flush();
    return true;
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const data = this.plain
      ? { items: this.items.map(({ edits: _, ...item }) => item) }
      : { items: this.items, works: this.works };
    const text = JSON.stringify(data);
    if (!this.send || text === this.sent) return;
    const id = this.send('direct.state', data);
    if (id === null) return;
    if (!this.plain) this.rich = [...this.rich.slice(-9), id];
    this.sent = text;
    this.asked = new Set(DirectReport.asks(this.items));
  }

  private static asks(items: readonly DirectShared[]): string[] {
    return items.filter((i) => i.state === 'wait').map((i) => `${i.tool}:${i.session}:${i.at}`);
  }
}
