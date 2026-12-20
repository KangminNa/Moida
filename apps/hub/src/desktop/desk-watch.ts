import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';

// 사람 손 감지 (H4, docs/허브.md 6 · 8j장). 허브가 손댄 뒤의 커서 자리 · 앞 창을 적어 두고,
// 다음 쓰기 전에 커서가 12px 넘게 움직였거나 다른 창이 앞에 오면 human_input으로 멈춘다

export interface DeskWindow {
  readonly window: string;
  readonly app: string;
  readonly title: string;
  readonly front?: boolean;
  /** macOS: 앱 묶음 id (com.apple.Notes). 막는 앱을 이름과 함께 이것으로도 본다 (H4d) */
  readonly bundle?: string;
}

/** 사람이 마우스를 움직였다고 보는 거리 (px) */
export const DEADBAND = 12;

export class DeskWatch {
  private cursor: { x: number; y: number } | null = null;
  private front: string | null = null;
  /** 쓰기 전에 본 그 앱의 창들 (expect event 'window') */
  before = new Set<string>();

  constructor(private readonly desk: DeskClient) {}

  /** 쓰기 전: 사람이 손댔는지 (커서 · 앞 창). 배경 창 모드(quiet)는 사람이 쓰는 중이라 보지 않는다 */
  async guard(w: DeskWindow, ctx: VerbContext, quiet = false): Promise<DeskWindow> {
    if (!quiet) await this.human(ctx);
    this.before = new Set((await this.windows(w.app, ctx)).map((x) => x.window));
    return w;
  }

  private async human(ctx: VerbContext): Promise<void> {
    if (this.cursor) {
      const now = (await this.desk.call('cursor', {}, ctx.signal)) as { x: number; y: number };
      if (Math.hypot(now.x - this.cursor.x, now.y - this.cursor.y) > DEADBAND)
        throw new HandError('human_input', '사람이 마우스를 움직였어요. 멈추고 물어요');
    }
    const front = (await this.desk.call('front', {}, ctx.signal)) as DeskWindow | null;
    if (this.front && front?.window !== this.front)
      throw new HandError(
        'human_input',
        `다른 창(${front?.app ?? '없음'})이 앞에 왔어요. 멈추고 물어요`,
      );
  }

  /** 허브가 손댄 뒤의 커서 · 앞 창을 적어 둔다 */
  async mark(ctx: VerbContext): Promise<void> {
    this.cursor = (await this.desk.call('cursor', {}, ctx.signal)) as { x: number; y: number };
    this.front =
      ((await this.desk.call('front', {}, ctx.signal)) as DeskWindow | null)?.window ?? null;
  }

  /** 키 · 글은 앞 창으로 간다: 지금 창이 앞이 아니면 앞으로 (사람이 바꾼 것은 guard가 먼저 잡는다) */
  async typed(w: DeskWindow, ctx: VerbContext, send: () => Promise<unknown>): Promise<void> {
    const front = (await this.desk.call('front', {}, ctx.signal)) as DeskWindow | null;
    if (front?.window !== w.window) {
      const out = (await this.desk.call('focus', { window: w.window }, ctx.signal)) as {
        front?: boolean;
      };
      if (!out.front) throw new HandError('human_input', '창을 앞으로 가져오지 못했어요');
    }
    await send();
  }

  async windows(app: string, ctx: VerbContext): Promise<DeskWindow[]> {
    const out = (await this.desk.call('windows', { app }, ctx.signal)) as {
      windows?: DeskWindow[];
    };
    return (out.windows ?? []).filter((x) => x.app.toLowerCase() === app.toLowerCase());
  }

  /** 손가락이 커서를 옮겼으면(마우스로 누름 · 굴림) 그 자리를 허브의 자리로 */
  moved(out: unknown): void {
    const c = (out as { cursor?: { x: number; y: number } } | null)?.cursor;
    if (c) this.cursor = c;
  }

  clear(): void {
    this.cursor = null;
    this.front = null;
    this.before.clear();
  }
}
