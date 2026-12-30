import { HandError, type VerbContext } from '../hands';
import { DeskAim, type DeskMark } from './desk-aim';
import type { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';
import { DeskNames } from './desk-names';
import { DeskPolicy } from './desk-policy';
import type { DeskSight } from './desk-sight';
import type { DeskWindow } from './desk-watch';
import { FlightPlace } from './flight-place';

// 좌표로 손대기 (V1 2026-12-22, docs/허브.md 5m장). 접근성 나무가 없는 앱(메신저 · 게임 엔진 · 그림으로 그린 화면)도 다룬다.
// 누르기 전에 그 점에 있는 앱을 읽어 막는 앱 · 범위 · 권한 · 사이트를 보고, 위험한 이름이면 그 컴퓨터의 사람에게 묻는다.
// 사람이 커서를 움직여도 다시 그 자리로 가서 누른다: 멈추는 길은 멈춤 단추와 단축키뿐이다

/** 커서가 미끄러지는 시간 (ms): 사람이 어디로 가는지 볼 만큼만 */
const GLIDE_MS = 120;
/** 표시하는 테두리의 반 */
const MARK = 18;
/** 이보다 긴 이름은 단추가 아니라 목록의 줄 · 글이다 (메일 제목의 "주문 확인") */
const NAME_MAX = 40;
/** Enter로 프로그램 · 명령을 실행하는 자리 (실행 창 · 시작 메뉴 · Spotlight) */
const LAUNCHERS = new Set([
  'explorer',
  'searchhost',
  'searchapp',
  'startmenuexperiencehost',
  'spotlight',
  'finder',
  'dock',
]);

/** Enter가 바로 보내기인 앱: 찾는 칸과 쓰는 칸을 화면만 보고 가르지 못한다 */
const CHATS = new Set([
  'kakaotalk',
  '카카오톡',
  'slack',
  'discord',
  'teams',
  'ms-teams',
  'microsoft teams',
  'telegram',
  'line',
  'whatsapp',
  'signal',
  'wechat',
  'messenger',
  'messages',
  '메시지',
  'mail',
  'outlook',
  'olk',
  'microsoft outlook',
  'thunderbird',
]);

export type TouchKind = 'click' | 'double' | 'scroll';

interface Touched {
  readonly app: string;
  readonly name: string;
}

interface How {
  readonly asked?: boolean;
  /** 이름으로 찾은 요소면 그 앱과 이름 */
  readonly want?: Touched | null;
  readonly behind?: DeskWindow | null;
  /** 사진에 찍힌 창 */
  readonly window?: DeskWindow | null;
  /** 이름을 알아야만 누른다 */
  readonly sure?: boolean;
}

export class DeskTouch {
  /** 허락받았지만 누르지 못한 자리: 앞에서 다시 할 때 또 묻지 않는다 */
  private agreed = '';

  constructor(
    private readonly desk: DeskClient,
    private readonly sight: DeskSight,
    private readonly browser: DeskBrowser,
    private readonly marker: (mark: DeskMark) => void,
  ) {}

  /** 사진 속 (x, y)에 손댄다. on은 그 자리에 보이는 글 (모델이 읽은 것). 돌려주는 것은 손댄 앱과 그 자리의 접근성 이름 */
  async at(
    spot: { readonly x: number; readonly y: number; readonly on?: string; readonly dy?: number },
    kind: TouchKind,
    ctx: VerbContext,
    /** 이미 사람에게 물었다 (보내기) */
    asked = false,
    /** 뒤에서 하면 그 창 (5i-3장) */
    behind: DeskWindow | null = null,
  ): Promise<Touched> {
    return this.touch(this.sight.place(spot.x, spot.y), spot, kind, ctx, { asked, behind });
  }

  /**
   * 화면의 자리에 바로 손댄다 (한 단계씩 하는 desktop.point). 무엇을 누르는지 이름도 글도 모르면 누르지 않는다:
   * 보내기 · 지우기인지 물을 길이 없다. window는 사진에 찍힌 창이고, 다른 앱이 가렸으면 누르지 않는다
   */
  on(
    at: { readonly x: number; readonly y: number },
    spot: { readonly on: string; readonly dy: number },
    kind: TouchKind,
    ctx: VerbContext,
    window: DeskWindow | null,
    behind: DeskWindow | null,
  ): Promise<Touched> {
    return this.touch(at, spot, kind, ctx, { behind, window, sure: true });
  }

  /** 이름으로 찾은 요소를 누른다 (배운 순서, D1c-2). 그 자리에 다른 것이 덮여 있으면 누르지 않는다 */
  async named(
    ref: string,
    name: string,
    w: DeskWindow,
    ctx: VerbContext,
    behind = false,
  ): Promise<Touched> {
    if (behind) {
      await this.site(w, ctx);
      const key = `${w.window} ${ref}`;
      if (DeskPolicy.riskyName(name)) await this.ask(name, key, ctx);
      const act = { ref, do: 'tap', ms: 0, quiet: true };
      await DeskAim.behind(this.desk, this.marker, ref, name, ctx.signal);
      try {
        await this.desk.call('act', act, ctx.signal);
      } finally {
        this.marker(null);
      }
      this.agreed = '';
      return { app: w.app, name };
    }
    const out = (await this.desk.call('act', { ref, do: 'show', ms: GLIDE_MS }, ctx.signal)) as {
      cursor?: { x: number; y: number };
    } | null;
    if (!out?.cursor) throw new HandError('not_found', `"${name}"이(가) 화면 밖에 있어요`);
    const want = { app: w.app, name: DeskNames.plain(name) };
    return this.touch(out.cursor, { on: name }, 'click', ctx, { want });
  }

  private async touch(
    p: { readonly x: number; readonly y: number },
    spot: { readonly on?: string; readonly dy?: number },
    kind: TouchKind,
    ctx: VerbContext,
    { asked = false, want = null, behind = null, window = null, sure = false }: How,
  ): Promise<Touched> {
    const at = { x: p.x, y: p.y, ...FlightPlace.only(behind) };
    const hit = (await this.desk.call('at', at, ctx.signal)) as DeskWindow & { name?: string };
    const name = hit.name ?? '';
    if (want && !DeskTouch.meets(want, { app: hit.app, name: DeskNames.plain(name) }))
      throw new HandError('stale_target', `"${spot.on}" 자리를 다른 것이 가리고 있어요`);
    if (!hit.app) throw new HandError('not_found', '그 자리에 앱이 없어요');
    if (window && hit.app.toLowerCase() !== window.app.toLowerCase())
      throw new HandError('stale_target', `그 자리를 다른 창(${hit.app})이 가리고 있어요`);
    if (sure && kind !== 'scroll' && !name && !spot.on)
      throw new HandError('not_found', '무엇을 누르는지 on에 그 자리의 글이나 그림을 적으세요');
    if (DeskPolicy.blocked(hit.app, hit.bundle))
      throw new HandError('secure', `${hit.app}은 다루지 않아요`);
    if (!ctx.allows(hit.app, 'write'))
      throw new HandError('out_of_scope', `${hit.app}은 권한 밖이에요`);
    await this.site(hit, ctx);
    if (kind !== 'scroll' && !asked) {
      const risky = [hit.name, spot.on].find(
        (n) => !!n && n.length <= NAME_MAX && DeskPolicy.riskyName(n),
      );
      if (risky) {
        const key = `${hit.window} ${risky} ${at.x} ${at.y}`;
        if (await this.ask(risky, key, ctx)) await this.again(at, hit, ctx);
      }
    }
    const unit = process.platform === 'darwin' ? 'pt' : 'px';
    const box = { x: p.x - MARK, y: p.y - MARK, w: MARK * 2, h: MARK * 2, unit } as const;
    this.marker({ box, label: spot.on ?? '' });
    try {
      const act = { ...at, app: hit.app, do: kind, ms: GLIDE_MS, dy: spot.dy ?? 0 };
      await this.desk.call('point', act, ctx.signal);
      this.agreed = '';
    } finally {
      this.marker(null);
    }
    return { app: hit.app, name };
  }

  /** 위험한 이름을 누르기 전에 묻는다. 이미 허락받은 자리면 false */
  private async ask(name: string, key: string, ctx: VerbContext): Promise<boolean> {
    if (this.agreed === key) return false;
    if (!(await ctx.ask(`"${name}" 누르기`)))
      throw new HandError('declined', `"${name}"를 거절했어요`);
    this.agreed = key;
    return true;
  }

  /** 사람이 답하는 사이 화면이 바뀌었을 수 있다: 그 자리가 물어본 그 단추일 때만 누른다 */
  private async again(
    at: { readonly x: number; readonly y: number },
    asked: DeskWindow & { name?: string },
    ctx: VerbContext,
  ): Promise<void> {
    const now = (await this.desk.call('at', at, ctx.signal)) as DeskWindow & { name?: string };
    const same = (['window', 'app', 'name'] as const).every((k) => now[k] === asked[k]);
    if (!same)
      throw new HandError(
        'stale_target',
        `확인하는 사이 화면이 바뀌었어요 ("${asked.name ?? ''}")`,
      );
    await this.site(now, ctx);
  }

  /** 그 자리의 이름이 찾은 이름과 맞는가. 단추 안의 글이나 줄 안의 칸이면 한쪽이 다른 쪽을 담는다 */
  private static meets(want: Touched, hit: Touched): boolean {
    if (hit.app !== want.app) return false;
    return !hit.name || hit.name.includes(want.name) || want.name.includes(hit.name);
  }

  /** 브라우저 창이면 지금 사이트가 스크립트의 sites 안이고 Moida의 화면이 아닌가 */
  site(w: DeskWindow, ctx: VerbContext): Promise<void> {
    return this.browser.guard(w, ctx);
  }

  /**
   * 묻지 않고 눌러도 되는 Enter인가: 모델이 검색이라고 한 짧은 한 줄이고, 프로그램을 실행하는 자리 · 메신저가 아닐 때만.
   * 나머지 Enter는 보내기일 수 있어 늘 묻는다 (원칙 7)
   */
  static searching(why: string, typed: string, app: string): boolean {
    return (
      why === 'search' &&
      typed.length > 0 &&
      typed.length <= NAME_MAX &&
      !typed.includes('\n') &&
      !LAUNCHERS.has(app.toLowerCase()) &&
      !DeskTouch.chats(app)
    );
  }

  /** 메신저 · 메일 앱인가 */
  static chats(app: string): boolean {
    return CHATS.has(app.trim().toLowerCase());
  }
}
