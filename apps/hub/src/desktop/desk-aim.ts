import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import { type DeskNode, DeskTree } from './desk-tree';
import { DEADBAND, type DeskWatch } from './desk-watch';

// 누를 곳 표시 (H4g 2026-12-18, docs/허브.md 8m장). 손대기 전에 커서를 그 요소로 미끄러뜨리고(0.2초),
// 앱이 그 요소의 상자에 테두리 · 이름표를 띄우게 한 뒤 0.25초 멈춘다. 표시는 누른 뒤에도 0.4초 더 남긴다(MarkLinger). 웹(브라우저 창)이든 앱이든 같은 길이다:
// 상자는 접근성 나무(Windows UIA 물리 px, Mac AX 포인트)에서 온다. 멈춘 사이 사람이 마우스를 움직이면 누르지 않는다

/** 커서가 미끄러지는 시간 (ms) */
export const GLIDE_MS = 200;
/** 표시를 띄우고 누르기 전까지 멈추는 시간 (ms) */
const HOLD_MS = 250;
/** 손댄 뒤 표시를 더 두는 시간 (ms). 일은 기다리지 않는다 */
const LINGER_MS = 400;

export interface DeskBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** px: Windows 물리 픽셀, pt: macOS 포인트 */
  readonly unit: 'px' | 'pt';
}

/** 앱에 보내는 표시 하나. null이면 끈다 */
export type DeskMark = { readonly box: DeskBox; readonly label: string } | null;

/** 끄기만 늦춘다: 사람은 어디를 눌렀는지 보고, 일은 멈추지 않는다. 다음 표시가 오면 바로 바꾼다 */
export class MarkLinger {
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly show: (mark: DeskMark) => void) {}

  mark(mark: DeskMark): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (mark) {
      this.show(mark);
      return;
    }
    this.timer = setTimeout(() => this.show(null), LINGER_MS);
    this.timer.unref();
  }
}

export class DeskAim {
  constructor(
    private readonly desk: DeskClient,
    private readonly watch: DeskWatch,
    private readonly wait: (ms: number) => Promise<unknown>,
    private readonly marker: (mark: DeskMark) => void,
  ) {}

  /** 그 요소로 커서를 옮기고 표시한 뒤 잠깐 멈춘다. 자리를 모르면(화면 밖) 표시 없이 넘어간다 */
  async at(ref: string, label: string, ctx: VerbContext): Promise<void> {
    const out = (await this.desk
      .call('act', { ref, do: 'show', ms: GLIDE_MS }, ctx.signal)
      .catch(() => null)) as { cursor?: { x: number; y: number }; box?: unknown } | null;
    this.watch.moved(out);
    const box = DeskAim.box(out?.box);
    if (!box || !out?.cursor) return;
    this.marker({ box, label: label.slice(0, 80) });
    await this.wait(HOLD_MS);
    const now = (await this.desk.call('cursor', {}, ctx.signal)) as { x: number; y: number };
    if (Math.hypot(now.x - out.cursor.x, now.y - out.cursor.y) > DEADBAND) {
      this.off();
      throw new HandError('human_input', '사람이 마우스를 움직였어요. 멈추고 물어요');
    }
  }

  /** 표시하고 멈춘 뒤 손대고, 끝나면(실패해도) 표시를 끈다. 배경 창 모드(quiet)면 커서 없이 표시만 하고 멈추지 않는다 */
  async around<T>(
    ref: string,
    label: string,
    ctx: VerbContext,
    act: () => Promise<T>,
    quiet = false,
  ): Promise<T> {
    if (quiet) await DeskAim.behind(this.desk, this.marker, ref, label, ctx.signal);
    else await this.at(ref, label, ctx);
    try {
      return await act();
    } finally {
      this.off();
    }
  }

  /** 뒤에서 누를 요소에 표시만 한다. 자리를 모르면 표시 없이 */
  static async behind(
    desk: DeskClient,
    marker: (mark: DeskMark) => void,
    ref: string,
    label: string,
    signal: AbortSignal,
  ): Promise<void> {
    const out = await desk.call('box', { ref }, signal).catch(() => null);
    const box = DeskAim.box((out as { box?: unknown } | null)?.box);
    if (box) marker({ box, label: label.slice(0, 80) });
  }

  /** 미리 보기 (H4h): 표시하고 멈춘 뒤 손대지 않고 끈다 */
  async show(node: DeskNode, ctx: VerbContext): Promise<void> {
    await this.around(node.ref, DeskTree.identity(node), ctx, async () => {});
  }

  off(): void {
    this.marker(null);
  }

  private static box(raw: unknown): DeskBox | null {
    const b = raw as Partial<DeskBox> | null | undefined;
    if (!b || ![b.x, b.y, b.w, b.h].every((n) => typeof n === 'number' && Number.isFinite(n)))
      return null;
    if ((b.w ?? 0) <= 0 || (b.h ?? 0) <= 0) return null;
    return {
      x: b.x ?? 0,
      y: b.y ?? 0,
      w: b.w ?? 0,
      h: b.h ?? 0,
      unit: b.unit === 'pt' ? 'pt' : 'px',
    };
  }
}
