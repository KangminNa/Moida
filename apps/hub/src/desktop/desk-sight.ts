import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import { DeskOverview, type DeskWindowFull, PHOTO_AREA } from './desk-overview';
import type { Box } from './pilot-answer';

// 화면 지켜보기 · 사진 · 좌표 (V1 2026-12-22, docs/허브.md 5m장). 모델은 영상을 받지 못한다: 앱이 화면을 0.1~0.25초마다 보며
// 바뀐 장면을 작은 사진으로 남기고(뜨는 중인 메뉴 · 잠깐 뜬 알림 · 지나간 화면), 멈춘 순간의 큰 사진과 시간 순으로 보낸다.
// 사진 속 자리를 화면의 자리로 바꾼다. 모델이 스스로 줄여 보지 않을 크기로 찍어야 좌표가 맞는다 (손가락이 평균 내어 줄인다)

const PHOTO_MAX = 240_000;
/** 멈췄는지 보는 사이 · 길어야 기다리는 시간 (ms). 움직이는 그림 · 영상은 멈추지 않는다 */
const LOOK_MS = 100;
const SETTLE_MS = 1500;
/** 이만큼 지났는데 화면의 1%보다 적게 움직이면(도는 그림 · 작은 영상) 멈춘 것으로 본다 (ms) */
const CALM_MS = 800;
/** 한 칸(96x60의 하나)이 바뀌었다고 보는 밝기 차이, 아직 움직인다고 보는 칸 수 (깜빡이는 글 커서는 한두 칸) */
const CELL_DIFF = 8;
const MOVING_CELLS = 3;
/** 새 장면으로 남길 만큼 바뀐 칸 수 (화면의 1%), 한 번에 보내는 지나간 장면 수, 그 장면의 넓이 (px) */
const SCENE_CELLS = 58;
const SCENES_MAX = 4;
const SCENE_AREA = 260_000;
/** 크게 볼 자리의 가장 짧은 변 (화면에서 차지하는 몫) */
const PART_MIN = 0.03;
/** 모델이 생각하는 동안 보는 사이 (ms) */
const WATCH_MS = 250;

interface Monitor {
  readonly n: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 보는 자리: 모니터 번호, 아니면 창 하나와 그 창이 띄운 메뉴 · 묻는 창 (뒤에서 할 때, 5i-3장) */
export type Frame = number | { readonly window: string };

export interface Photo {
  readonly type: string;
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly monitor: Monitor;
}

export class DeskSight {
  /** 마지막 사진: 좌표는 늘 이 사진의 것이다 */
  private last: Pick<Photo, 'width' | 'height' | 'monitor'> | null = null;
  /** 아직 보내지 않은 지나간 장면과 마지막으로 남긴 모습 */
  private scenes: string[] = [];
  private kept: Uint8Array | null = null;

  constructor(
    private readonly desk: DeskClient,
    private readonly overview: DeskOverview,
    private readonly wait: (ms: number) => Promise<unknown>,
    private readonly now = () => Date.now(),
  ) {}

  /** 지금 화면 한 장: 좌표의 바탕 */
  async shoot(frame: Frame, ctx: VerbContext): Promise<Photo> {
    const photo = await this.take(frame, PHOTO_AREA, ctx);
    this.remember(photo);
    return photo;
  }

  /** 지금 사진의 네모 → 화면에서 차지하는 몫 (0~1). 사진 밖이면 잘라 내고, 남는 것이 없으면 다시 고르게 한다 */
  part([x0, y0, x1, y1]: Box): Box {
    const p = this.last;
    if (!p) throw new HandError('not_found', '먼저 화면을 보세요');
    const at = (v: number, size: number) => Math.min(Math.max(v / size, 0), 1);
    const part: Box = [at(x0, p.width), at(y0, p.height), at(x1, p.width), at(y1, p.height)];
    if (part[2] - part[0] < PART_MIN || part[3] - part[1] < PART_MIN)
      throw new HandError(
        'not_found',
        `크게 볼 자리가 너무 작거나 사진(${p.width}x${p.height}) 밖이에요`,
      );
    return part;
  }

  /** 그 부분만 줄이지 않고 찍는다 (V5a). 좌표의 바탕은 바뀌지 않는다 */
  async closeUp(crop: Box, frame: Frame, ctx: VerbContext): Promise<string> {
    return (await this.take(frame, PHOTO_AREA, ctx, crop)).image;
  }

  /** 손 전체의 읽기 권한이 없으면 볼 수 있는 창의 자리만 남긴다. 가릴 창은 찍을 때마다 새로 읽는다 */
  private async take(frame: Frame, area: number, ctx: VerbContext, crop?: Box): Promise<Photo> {
    if (typeof frame !== 'number') {
      const args = { ...frame, family: true, max: PHOTO_MAX, area, ...(crop ? { crop } : {}) };
      return (await this.desk.call('shot', args, ctx.signal)) as Photo;
    }
    const windows = await this.overview.all(ctx);
    const hide = windows.filter((w) => DeskOverview.hidden(w, ctx)).map((w) => w.window);
    const only = !ctx.allows('');
    const args = {
      monitor: frame,
      max: PHOTO_MAX,
      area,
      hide,
      ...(only ? { only } : {}),
      ...(crop ? { crop } : {}),
    };
    return (await this.desk.call('screen', args, ctx.signal)) as Photo;
  }

  /** 앞에서 남긴 것과 많이 다르면 장면으로 남긴다. 돌려주는 것은 지금 모습 */
  async glance(frame: Frame, ctx: VerbContext, seen?: Uint8Array): Promise<Uint8Array> {
    const now = seen ?? (await this.gray(frame, ctx.signal));
    if (this.kept && DeskSight.cells(this.kept, now) >= SCENE_CELLS) {
      this.scenes.push((await this.take(frame, SCENE_AREA, ctx)).image);
      if (this.scenes.length > SCENES_MAX) this.scenes.shift();
      this.kept = now;
    }
    return now;
  }

  /** 모은 장면을 꺼낸다 (시간 순) */
  passed(): string[] {
    const out = this.scenes;
    this.scenes = [];
    return out;
  }

  /** 모델이 생각하는 동안 지켜본다. 돌려주는 것은 답과 그때의 모습 */
  async during<T>(
    thinking: Promise<T>,
    frame: Frame,
    ctx: VerbContext,
  ): Promise<{ answer: T; gray: Uint8Array | null }> {
    let over = false;
    const end = () => {
      over = true;
    };
    const watched = thinking.then(end, end);
    let gray: Uint8Array | null = null;
    while (!over && !ctx.signal.aborted) {
      await Promise.race([watched, this.wait(WATCH_MS)]);
      // 답이 왔으면 화면이 그대로인지만 본다. 장면 사진은 다음에 볼 때 남긴다 (답을 손에 쥐고 기다리지 않게)
      gray = over ? await this.gray(frame, ctx.signal) : await this.glance(frame, ctx);
    }
    return { answer: await thinking, gray };
  }

  /** desktop.screen이 찍은 것도 좌표의 바탕이 된다 (desktop.point) */
  remember(photo: unknown): void {
    const p = photo as Partial<Photo> | null;
    this.last =
      p?.width && p.height && p.monitor?.w
        ? { width: p.width, height: p.height, monitor: p.monitor }
        : null;
  }

  /** 새 일: 앞의 일의 화면을 잊는다 */
  forget(): void {
    this.last = null;
    this.scenes = [];
    this.kept = null;
  }

  /** 사진 속 자리 → 화면의 자리 (Windows는 물리 px, macOS는 점) */
  place(x: number, y: number): { x: number; y: number } {
    const p = this.last;
    if (!p) throw new HandError('not_found', '먼저 desktop.screen으로 화면을 보세요');
    if (x < 0 || y < 0 || x >= p.width || y >= p.height)
      throw new HandError('not_found', `(${x}, ${y})는 사진(${p.width}x${p.height}) 밖이에요`);
    return {
      x: Math.round(p.monitor.x + ((x + 0.5) * p.monitor.w) / p.width),
      y: Math.round(p.monitor.y + ((y + 0.5) * p.monitor.h) / p.height),
    };
  }

  /** 그 창이 있는 모니터 번호 (창 가운데로). 모르면 1 */
  async monitorOf(w: DeskWindowFull | null, signal: AbortSignal): Promise<number> {
    if (!w?.rect) return 1;
    const out = (await this.desk.call('monitors', {}, signal).catch(() => null)) as {
      monitors?: Monitor[];
    } | null;
    const x = w.rect.x + w.rect.w / 2;
    const y = w.rect.y + w.rect.h / 2;
    const on = out?.monitors?.find((m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h);
    return on?.n ?? 1;
  }

  /** 화면이 멈출 때까지 기다린다. 돌려주는 것은 멈춘 모습(96x60 회색) */
  async settled(frame: Frame, ctx: VerbContext): Promise<Uint8Array> {
    // 찍는 데 걸린 시간도 센다: 찍기가 느린 컴퓨터에서 한도가 몇 배로 늘지 않게
    const from = this.now();
    let before = await this.gray(frame, ctx.signal);
    for (let waited = 0; waited < SETTLE_MS; ) {
      await this.wait(LOOK_MS);
      const now = await this.gray(frame, ctx.signal);
      waited = Math.max(waited + LOOK_MS, this.now() - from);
      const still = DeskSight.cells(before, now) < (waited >= CALM_MS ? SCENE_CELLS : MOVING_CELLS);
      before = now;
      if (still) break;
      await this.glance(frame, ctx, now);
    }
    this.kept = before;
    return before;
  }

  private async gray(frame: Frame, signal: AbortSignal): Promise<Uint8Array> {
    const args = typeof frame === 'number' ? { monitor: frame } : { ...frame, family: true };
    const out = (await this.desk.call('thumb', args, signal)) as { gray?: unknown };
    return Buffer.from(String(out.gray ?? ''), 'base64');
  }

  /** 두 모습에서 바뀐 칸의 수. 크기가 다르면 다 바뀐 것으로 */
  static cells(a: Uint8Array, b: Uint8Array): number {
    if (a.length !== b.length) return Number.MAX_SAFE_INTEGER;
    let n = 0;
    for (let i = 0; i < a.length; i++) if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > CELL_DIFF) n += 1;
    return n;
  }
}
