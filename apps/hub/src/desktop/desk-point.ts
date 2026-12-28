import { HandError, type Verb, type VerbContext } from '../hands';
import type { DeskOpen } from './desk-open';
import { DeskPhotos } from './desk-photos';
import type { DeskQuiet } from './desk-quiet';
import type { DeskSeat } from './desk-seat';
import { DeskSight } from './desk-sight';
import type { DeskTouch } from './desk-touch';
import type { DeskWindow } from './desk-watch';

// 사진의 자리 누르기 (desktop.point, docs/허브.md 8k장). 한 단계씩 할 때의 기본 길이다 (2026-12-28):
// 나무를 읽어 이름을 찾고 누른 뒤 다시 읽어 견주는 것보다 절반 넘게 빠르고, 나무가 없는 앱도 된다.
// 창 사진의 자리면 그 창을 먼저 지금 창으로 하고, 누른 뒤 화면이 바뀌면 멈출 때까지 기다린다 (다음 사진이 움직이는 중의 것이 아니게)

type Args = Readonly<Record<string, unknown>>;

/** 누른 뒤 바뀌었는지 보는 때 (ms) */
const WAITS = [80, 200];

export class DeskPoint {
  constructor(
    private readonly sight: DeskSight,
    private readonly photos: DeskPhotos,
    private readonly touch: DeskTouch,
    private readonly hand: {
      readonly quiet: DeskQuiet;
      readonly seat: DeskSeat;
      readonly opener: DeskOpen;
      readonly wait: (ms: number) => Promise<unknown>;
      readonly attach: (w: DeskWindow) => void;
      readonly current: () => DeskWindow | null;
      readonly need: () => DeskWindow;
      readonly after: (ctx: VerbContext) => Promise<void>;
    },
  ) {}

  verb(): Verb {
    return {
      mode: 'write',
      target: () => this.hand.current()?.app ?? null,
      confirm: () => false,
      run: (args, ctx) => this.run(args, ctx).finally(() => this.hand.after(ctx)),
    };
  }

  private async run(args: Args, ctx: VerbContext): Promise<Record<string, unknown>> {
    const { quiet, seat, opener, attach, current, need } = this.hand;
    const [x, y] = [Number(args.x), Number(args.y)];
    if (!Number.isFinite(x + y)) throw new HandError('not_found', 'x · y는 그 사진의 픽셀이에요');
    const kind = args.do === 'double' || args.do === 'scroll' ? args.do : 'click';
    const on = typeof args.on === 'string' ? args.on : '';
    const photo = this.photos.find(args.photo, ctx);
    if (photo.window && current()?.window !== photo.window.window) {
      await opener.use(photo.window, ctx);
      attach(photo.window);
    }
    const behind = (await quiet.on(ctx)) ? need() : null;
    if (behind) await seat.check(behind, ctx);
    const at = await this.photos.place(photo, x, y, ctx);
    const before = await this.sight.gray(photo.frame, ctx.signal);
    if (!DeskPhotos.same(photo, before, x, y))
      throw new HandError('stale_target', '사진을 찍은 뒤 그 자리가 바뀌었어요. 다시 보세요');
    const dy = typeof args.dy === 'number' ? args.dy : 600;
    const spot = { on, dy };
    const { app } = await this.touch.on(at, spot, kind, ctx, photo.window, behind);
    for (const ms of WAITS) {
      await this.hand.wait(ms);
      const now = await this.sight.gray(photo.frame, ctx.signal).catch(() => null);
      // 창이 닫혔다
      if (now === null) return { app, changed: true };
      if (DeskSight.cells(before, now) === 0) continue;
      await this.sight.settled(photo.frame, ctx).catch(() => null);
      return { app, changed: true };
    }
    // 글자 하나 · 체크 표시는 이 견주기에 잡히지 않는다: 그대로라고 하지 않고 돌려준 사진으로 보게 한다
    return { app };
  }
}
