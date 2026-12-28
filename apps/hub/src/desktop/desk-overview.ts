import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import { DeskPolicy } from './desk-policy';
import type { DeskWindow } from './desk-watch';

// 데스크톱 전체 보기 (H4e, docs/허브.md 8k장). 손이 "지금 창" 하나에 붙기 전에 화면 전체를 본다:
// 모든 창(가상 데스크톱 · 최소화 포함) · 화면 전체 그림 · 설치된 앱 · 데스크톱 옮겨 가기.
// 막는 앱과 이 스크립트가 닿을 수 없는 앱(범위 · 권한 밖)의 창은 제목을 빼고 그림에서 칠한다 (손가락이 칠한다).
// 화면 전체는 데스크톱 손 전체의 읽기 권한(대상 없음)일 때만 본다: 앱 하나의 권한으로는 그 앱의 창만 다룬다

type Args = Readonly<Record<string, unknown>>;

/** 손가락이 주는 창 하나 (windows) */
export interface DeskWindowFull extends DeskWindow {
  readonly minimized?: boolean;
  /** 이 창을 띄운 창 (묻는 창). Windows만 */
  readonly owner?: string | null;
  /** 가상 데스크톱 번호 (1부터). macOS는 지금 Space면 1, 다른 Space면 null */
  readonly desktop?: number | null;
  /** 지금 데스크톱(Space)에 있나 */
  readonly here?: boolean;
  readonly rect?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
}

/** 화면 사진의 넓이 한도 (px): 모델이 줄이지 않고 그대로 보는 크기라야 사진의 좌표가 맞는다 (V1, desk-sight.ts) */
export const PHOTO_AREA = 1_000_000;
/** 화면 그림의 한도 (바이트) */
const SCREEN_MAX = 240_000;
/** 깔린 앱 목록을 다시 읽지 않는 동안 (ms). 바로 가기를 하나씩 풀어 느리다 */
const APPS_MS = 10 * 60_000;
/** 창 목록에서 가린 창의 제목 자리 */
const HIDDEN = '[가림]';

export class DeskOverview {
  private known: { at: number; apps: readonly { name: string; app: string }[] } | null = null;

  constructor(private readonly desk: DeskClient) {}

  /** 모든 창 (위에서 아래로) */
  async all(ctx: VerbContext): Promise<DeskWindowFull[]> {
    const out = (await this.desk.call('windows', {}, ctx.signal)) as {
      windows?: DeskWindowFull[];
    };
    return out.windows ?? [];
  }

  /** 이 스크립트가 보면 안 되는 창: 막는 앱 · 범위 밖 · 권한 없는 앱 */
  static hidden(w: DeskWindow, ctx: VerbContext): boolean {
    return DeskPolicy.blocked(w.app, w.bundle) || !ctx.allows(w.app);
  }

  /** 화면 전체: 그림(가릴 창은 칠함) · 모든 창 · 데스크톱들 */
  async screen(args: Args, ctx: VerbContext) {
    const windows = await this.all(ctx);
    const hide = windows.filter((w) => DeskOverview.hidden(w, ctx)).map((w) => w.window);
    const monitor = Number.isInteger(args.monitor) ? Number(args.monitor) : 1;
    const shot = (await this.desk.call(
      'screen',
      { monitor, max: SCREEN_MAX, area: PHOTO_AREA, hide },
      ctx.signal,
    )) as Record<string, unknown>;
    const desks = await this.desktops(ctx);
    return {
      type: shot.type,
      image: shot.image,
      width: shot.width,
      height: shot.height,
      monitor: shot.monitor,
      ...desks,
      windows: DeskOverview.lines(windows, ctx),
    };
  }

  /** 데스크톱(Space) 목록과 지금 번호 */
  async desktops(ctx: VerbContext): Promise<Record<string, unknown>> {
    const out = (await this.desk.call('desktops', {}, ctx.signal)) as Record<string, unknown>;
    return { desktops: out.desktops ?? [], current: out.current ?? null };
  }

  /** 데스크톱 n으로(Windows) · 옆으로(dir: left · right). 옮긴 뒤의 창 목록을 돌려준다 */
  async go(args: Args, ctx: VerbContext): Promise<Record<string, unknown>> {
    const n = Number.isInteger(args.n) ? Number(args.n) : null;
    const dir = args.dir === 'left' || args.dir === 'right' ? args.dir : null;
    if (n === null && dir === null)
      throw new HandError('not_found', 'n(데스크톱 번호)이나 dir(left · right)을 주세요');
    await this.desk.call('desktop_go', n === null ? { dir } : { n }, ctx.signal);
    return {
      ...(await this.desktops(ctx)),
      windows: DeskOverview.lines(await this.all(ctx), ctx),
    };
  }

  /** 설치된 앱 (이름 · 앱 이름) + 떠 있나 · 막는 앱인가 */
  async apps(args: Args, ctx: VerbContext): Promise<Record<string, unknown>> {
    const q = typeof args.q === 'string' ? args.q.slice(0, 60) : '';
    const out = (await this.desk.call('apps', { q }, ctx.signal)) as {
      apps?: { name: string; app: string }[];
    };
    const running = new Set((await this.all(ctx)).map((w) => w.app.toLowerCase()));
    return {
      apps: (out.apps ?? []).map((a) => ({
        name: a.name,
        app: a.app,
        running: running.has(a.app.toLowerCase()),
        blocked: DeskPolicy.blocked(a.app),
      })),
    };
  }

  /** 깔린 앱 모두 (잠깐 기억한다). 읽지 못하면 빈 목록 */
  async installed(ctx: VerbContext): Promise<readonly { name: string; app: string }[]> {
    if (this.known && Date.now() - this.known.at < APPS_MS) return this.known.apps;
    const out = (await this.desk.call('apps', { q: '' }, ctx.signal).catch(() => null)) as {
      apps?: { name: string; app: string }[];
    } | null;
    ctx.signal.throwIfAborted();
    if (!out?.apps) return [];
    this.known = { at: Date.now(), apps: out.apps };
    return out.apps;
  }

  /** 앱 띄우기 (url이면 그 브라우저로 그 주소, H4f). 못 띄우면 비슷한 앱 이름을 싣는다 */
  async launch(app: string, url: string | null, ctx: VerbContext): Promise<void> {
    await this.desk
      .call('launch', url ? { app, url } : { app }, ctx.signal)
      .catch(async (error) => {
        if (error instanceof HandError && error.code === 'not_found')
          throw new HandError('not_found', await this.suggest(app, ctx));
        throw error;
      });
  }

  /** open{app}이 못 띄운 이름: 비슷한 설치된 앱의 이름을 오류에 싣는다 (Moda가 골라 다시 연다) */
  private async suggest(app: string, ctx: VerbContext): Promise<string> {
    const out = (await this.desk.call('apps', { q: app }, ctx.signal).catch(() => null)) as {
      apps?: { name: string; app: string }[];
    } | null;
    const near = (out?.apps ?? [])
      .filter((a) => !DeskPolicy.blocked(a.app))
      .slice(0, 5)
      .map((a) => `${a.name}(${a.app})`);
    return near.length > 0
      ? `${app}를 찾지 못했어요. 비슷한 앱: ${near.join(' · ')}`
      : `${app}를 찾지 못했어요. desktop.apps로 설치된 앱을 보세요`;
  }

  /** window{id, app}: 화면 목록의 창 하나 (다른 데스크톱이어도). app은 그 창의 앱과 같아야 한다 */
  async pick(args: Args, ctx: VerbContext): Promise<DeskWindow> {
    const id = String(args.id);
    const w = (await this.all(ctx)).find((x) => x.window === id);
    if (!w)
      throw new HandError('stale_target', `${id} 창이 없어요. desktop.screen으로 다시 보세요`);
    const app = DeskPolicy.app(args.app);
    if (app && app.toLowerCase() !== w.app.toLowerCase())
      throw new HandError('stale_target', `${id} 창은 ${w.app}의 것이에요`);
    return w;
  }

  /** Moda에게 보이는 창 줄: 가린 창은 제목을 뺀다 */
  static lines(windows: readonly DeskWindowFull[], ctx: VerbContext) {
    return windows.map((w) => {
      const hidden = DeskOverview.hidden(w, ctx);
      return {
        id: w.window,
        app: w.app,
        title: hidden ? HIDDEN : w.title,
        front: w.front === true,
        minimized: w.minimized === true,
        desktop: w.desktop ?? null,
        here: w.here !== false,
        rect: w.rect ?? null,
        hidden,
      };
    });
  }
}
