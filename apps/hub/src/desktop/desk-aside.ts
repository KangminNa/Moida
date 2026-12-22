import { HandError } from '../hands';
import { type DeskClient, DeskProcess } from './desk-client';

// 누르기 전에 우리 창(O.D · 입력 바)을 비킨다 (V2, docs/허브.md 5p장).
// O.D는 늘 맨 위에 있어 그대로 두면 Moda의 클릭을 대신 받는다. 화면의 점에 손대는 부름 앞에서 껍데기에 비키라고 하고,
// 비켰다는 답을 받은 뒤에만 손댄다. 0.3초 안에 답이 없으면 한 번 더 묻고, 그래도 없으면 누르지 않는다
export class AsideDesk implements DeskClient {
  static readonly WAIT_MS = 300;
  /** 잇달아 누르는 동안 껐다 켰다 하지 않게 */
  static readonly HOLD_MS = 400;
  /** 화면의 점에 손대거나 그 점의 창을 읽는 부름 */
  private static readonly TOUCH: ReadonlySet<string> = new Set(['at', 'point', 'act']);

  private busy = 0;
  private back: NodeJS.Timeout | null = null;

  constructor(
    private readonly desk: DeskClient,
    /** 비키기 · 돌아오기. 껍데기가 그렇게 했으면 true */
    private readonly aside: (on: boolean, ms: number) => Promise<boolean>,
  ) {}

  /** 이 컴퓨터의 손가락: Windows(H4a) · macOS(H4b). 없으면 null */
  static open(aside: (on: boolean, ms: number) => Promise<boolean>): AsideDesk | null {
    const here = process.platform === 'win32' || process.platform === 'darwin';
    const path = here ? DeskProcess.find() : null;
    return path ? new AsideDesk(new DeskProcess(path), aside) : null;
  }

  async call(
    op: string,
    args?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!AsideDesk.TOUCH.has(op)) return this.desk.call(op, args, signal);
    this.busy += 1;
    if (this.back) clearTimeout(this.back);
    this.back = null;
    try {
      const clear =
        (await this.aside(true, AsideDesk.WAIT_MS)) || (await this.aside(true, AsideDesk.WAIT_MS));
      if (!clear) throw new HandError('timeout', 'O.D 창이 비키지 않아 누르지 않았어요');
      return await this.desk.call(op, args, signal);
    } finally {
      this.busy -= 1;
      if (this.busy === 0)
        this.back = setTimeout(() => {
          this.back = null;
          void this.aside(false, 0);
        }, AsideDesk.HOLD_MS);
    }
  }

  close(): void {
    this.desk.close();
  }
}
