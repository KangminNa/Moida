import { HandError } from '../hands';
import { type DeskClient, DeskProcess } from './desk-client';

// 누르기 전에 우리 창(O.D · 대화창)을 비킨다 (V2, docs/허브.md 5p장).
// O.D는 늘 맨 위에 있어 그대로 두면 Moda의 클릭을 대신 받는다. 화면의 점에 손대는 부름 앞에서 껍데기에 비키라고 하고,
// 비켰다는 답을 받은 뒤에만 손댄다. 0.3초 안에 답이 없으면 한 번 더 묻고, 그래도 없으면 누르지 않는다.
// 대화창이 키보드를 쥐고 있으면 Moda가 칠 글자가 대화창으로 들어가므로 글자를 치는 부름도 비킨 뒤에 한다 (비킬 때 키보드를 쓰던 앱에 돌려준다).
// 사람이 대화창에 쓰는 중이면 손이 멈출 때까지 기다린다: 그 글자가 일하는 앱으로 들어가지 않게
export interface AsideScreen {
  /** 비키기 · 돌아오기. 껍데기가 그렇게 했으면 true */
  aside(on: boolean, ms: number): Promise<boolean>;
  /** 대화창에 글자를 친 지 ms가 안 됐나 */
  typing(ms: number): boolean;
}

export class AsideDesk implements DeskClient {
  static readonly WAIT_MS = 300;
  /** 잇달아 누르는 동안 껐다 켰다 하지 않게 */
  static readonly HOLD_MS = 400;
  /** 대화창에 마지막 글자를 친 뒤 이만큼 조용하면 쓰기를 멈춘 것으로 본다 */
  static readonly TYPED_MS = 1_200;
  /** 이만큼 기다려도 쓰고 있으면 하지 않는다 */
  static readonly TYPING_MAX_MS = 8_000;
  /** 화면의 점에 손대거나 그 점의 창을 읽는 부름 · 글자를 치는 부름 */
  private static readonly TOUCH: ReadonlySet<string> = new Set([
    'at',
    'point',
    'act',
    'keys',
    'text',
  ]);

  private busy = 0;
  private back: NodeJS.Timeout | null = null;

  constructor(
    private readonly desk: DeskClient,
    private readonly screen: () => AsideScreen,
  ) {}

  /** 이 컴퓨터의 손가락: Windows(H4a) · macOS(H4b). 없으면 null */
  static open(screen: () => AsideScreen): AsideDesk | null {
    const here = process.platform === 'win32' || process.platform === 'darwin';
    const path = here ? DeskProcess.find() : null;
    return path ? new AsideDesk(new DeskProcess(path), screen) : null;
  }

  async call(
    op: string,
    args?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!AsideDesk.TOUCH.has(op)) return this.desk.call(op, args, signal);
    const screen = this.screen();
    await this.hush(screen, signal);
    this.busy += 1;
    if (this.back) clearTimeout(this.back);
    this.back = null;
    try {
      const clear =
        (await screen.aside(true, AsideDesk.WAIT_MS)) ||
        (await screen.aside(true, AsideDesk.WAIT_MS));
      if (!clear) throw new HandError('timeout', 'O.D 창이 비키지 않아 누르지 않았어요');
      return await this.desk.call(op, args, signal);
    } finally {
      this.busy -= 1;
      if (this.busy === 0)
        this.back = setTimeout(() => {
          this.back = null;
          void screen.aside(false, 0);
        }, AsideDesk.HOLD_MS);
    }
  }

  /** 사람이 대화창에 쓰는 동안 기다린다 */
  private async hush(screen: AsideScreen, signal?: AbortSignal): Promise<void> {
    const until = Date.now() + AsideDesk.TYPING_MAX_MS;
    while (screen.typing(AsideDesk.TYPED_MS)) {
      if (signal?.aborted) return;
      if (Date.now() >= until)
        throw new HandError('timeout', 'O.D 대화창에 쓰는 중이라 손대지 않았어요');
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  close(): void {
    this.desk.close();
  }
}
