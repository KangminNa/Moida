import type { DeskClient } from './desk-client';
import type { DeskWindowFull } from './desk-overview';
import type { Rect } from './desk-seat';
import type { DeskWindow } from './desk-watch';

// 지금 다루는 창의 자리 (docs/허브.md 8h장). 껍데기는 그 창이 있는 모니터에만 작업 중 테두리를 두르고,
// 커서 고리는 Moda가 커서를 움직일 때만 보인다. 일은 기다리지 않는다: 자리를 모르면 앞에 알린 것이 남는다

/** behind면 뒤에서 한다 (커서는 사람의 것) */
export type StageAt = { readonly box: Rect; readonly behind: boolean } | null;

/** 같은 창의 자리를 다시 보는 사이 (ms) */
const AGAIN_MS = 2_000;

export class DeskStage {
  /** 알릴 곳. 없으면 창 목록을 읽지 않는다 */
  told: ((at: StageAt) => void) | null = null;
  private last: { readonly window: string; readonly behind: boolean; readonly at: number } | null =
    null;

  constructor(
    private readonly desk: Pick<DeskClient, 'call'>,
    private readonly behind: () => boolean,
    private readonly now = () => Date.now(),
  ) {}

  /** 이 창을 다룬다 */
  at(w: DeskWindow): void {
    if (!this.told) return;
    const { last } = this;
    const behind = this.behind();
    const same = last?.window === w.window && last.behind === behind;
    if (same && this.now() - last.at < AGAIN_MS) return;
    const mine = { window: w.window, behind, at: this.now() };
    this.last = mine;
    void this.look(mine);
  }

  /** 일이 끝났다. 읽던 자리도 버린다 */
  clear(): void {
    this.last = null;
    this.told?.(null);
  }

  private async look(mine: NonNullable<DeskStage['last']>): Promise<void> {
    const out = (await this.desk.call('windows', {}).catch(() => null)) as {
      windows?: DeskWindowFull[];
    } | null;
    // 그사이 다른 창으로 갔거나 끝났다
    if (this.last !== mine) return;
    const box = out?.windows?.find((x) => x.window === mine.window)?.rect;
    if (box) this.told?.({ box, behind: mine.behind });
  }
}
