import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import type { DeskWindowFull } from './desk-overview';
import type { DeskSight, Frame, Photo } from './desk-sight';
import type { DeskWindow } from './desk-watch';

// 보여 준 사진 기억하기 (2026-12-28, docs/허브.md 8k장). hub_look · hub_act는 저마다 짧은 스크립트라, 사진을 보고 다음 요청에서
// 그 자리를 누르려면 스크립트가 끝나도 사진의 자리를 알아야 한다. 사진마다 번호를 붙여 몇 장만 기억한다.
// 여러 대화가 번갈아 볼 수 있으니, 번호를 적지 않으면 같은 스크립트가 찍은 것만 쓴다.
// 그사이 창이 옮겨졌으면 그만큼 옮겨 누르고, 누를 곳의 둘레가 달라졌으면 누르지 않는다

const KEEP = 8;
const KEEP_MS = 10 * 60_000;
/** 모습은 96x60칸이다. 누를 곳 둘레의 칸 수와, 달라졌다고 보는 칸 수 · 밝기 차이 */
const COLS = 96;
const ROWS = 60;
const AROUND = { x: 8, y: 5 };
const MOVED_CELLS = 20;
const CELL_DIFF = 8;

type Rect = NonNullable<DeskWindowFull['rect']>;

export interface KeptPhoto {
  readonly id: string;
  readonly script: string;
  readonly at: number;
  readonly frame: Frame;
  /** 창 하나를 찍은 것이면 그 창과 그때의 자리 */
  readonly window: DeskWindow | null;
  readonly rect: Rect | null;
  readonly width: number;
  readonly height: number;
  readonly area: Photo['monitor'];
  readonly gray: Uint8Array;
}

export class DeskPhotos {
  private kept: KeptPhoto[] = [];
  private n = 0;

  constructor(
    private readonly desk: DeskClient,
    private readonly sight: DeskSight,
    private readonly now = () => Date.now(),
  ) {}

  /** 보여 줄 사진을 기억하고 번호를 준다. 자리를 모르는 사진이면 빈 것 */
  async keep(
    raw: unknown,
    window: DeskWindow | null,
    ctx: VerbContext,
  ): Promise<{ photo?: string }> {
    const p = raw as Partial<Photo> | null;
    if (!p?.width || !p.height || !p.monitor?.w) return {};
    const frame: Frame = window ? { window: window.window } : p.monitor.n;
    const gray = await this.sight.gray(frame, ctx.signal);
    const rect = window ? await this.rect(window, ctx) : null;
    this.n += 1;
    const id = `p${this.n}`;
    const { width, height, monitor: area } = p;
    const one = { id, script: ctx.scriptId, at: this.now(), frame, window, rect };
    this.kept = [...this.kept, { ...one, width, height, area, gray }].slice(-KEEP);
    return { photo: id };
  }

  /** 화면이 다른 작업에 넘어갔다: 앞에서 본 사진의 자리로 누르지 않는다 */
  clear(): void {
    this.kept = [];
  }

  find(id: unknown, ctx: VerbContext): KeptPhoto {
    const fresh = this.kept.filter((p) => this.now() - p.at < KEEP_MS);
    if (id === undefined) {
      const mine = fresh.filter((p) => p.script === ctx.scriptId).at(-1);
      if (mine) return mine;
      throw new HandError('not_found', '어느 사진의 자리인지 photo에 사진 번호를 적으세요');
    }
    const found = fresh.find((p) => p.id === id);
    if (!found) throw new HandError('stale_target', '오래된 사진이에요. 화면을 다시 보세요');
    return found;
  }

  /** 사진 속 자리 → 지금 화면의 자리. 창이 옮겨졌으면 따라가고, 크기가 달라졌으면 다시 보게 한다 */
  async place(photo: KeptPhoto, x: number, y: number, ctx: VerbContext) {
    const { width, height, area, window, rect } = photo;
    if (x < 0 || y < 0 || x >= width || y >= height)
      throw new HandError('not_found', `(${x}, ${y})는 사진(${width}x${height}) 밖이에요`);
    let shift = { x: 0, y: 0 };
    if (window && rect) {
      const now = await this.rect(window, ctx);
      if (!now) throw new HandError('stale_target', '그 창이 없어요. 화면을 다시 보세요');
      if (Math.abs(now.w - rect.w) > 2 || Math.abs(now.h - rect.h) > 2)
        throw new HandError('stale_target', '창의 크기가 바뀌었어요. 화면을 다시 보세요');
      shift = { x: now.x - rect.x, y: now.y - rect.y };
    }
    return {
      x: Math.round(area.x + ((x + 0.5) * area.w) / width) + shift.x,
      y: Math.round(area.y + ((y + 0.5) * area.h) / height) + shift.y,
    };
  }

  /** 누를 곳의 둘레가 사진을 찍은 때와 같은가. 다른 곳에서 도는 영상 · 알림은 보지 않는다 */
  static same(photo: KeptPhoto, now: Uint8Array, x: number, y: number): boolean {
    if (now.length !== COLS * ROWS || photo.gray.length !== now.length) return true;
    const col = Math.floor((x / photo.width) * COLS);
    const row = Math.floor((y / photo.height) * ROWS);
    let moved = 0;
    for (let r = Math.max(0, row - AROUND.y); r <= Math.min(ROWS - 1, row + AROUND.y); r++)
      for (let c = Math.max(0, col - AROUND.x); c <= Math.min(COLS - 1, col + AROUND.x); c++) {
        const i = r * COLS + c;
        if (Math.abs((photo.gray[i] ?? 0) - (now[i] ?? 0)) > CELL_DIFF) moved += 1;
      }
    return moved < MOVED_CELLS;
  }

  private async rect(w: DeskWindow, ctx: VerbContext): Promise<Rect | null> {
    const out = (await this.desk.call('windows', {}, ctx.signal)) as {
      windows?: DeskWindowFull[];
    };
    return out.windows?.find((x) => x.window === w.window)?.rect ?? null;
  }
}
