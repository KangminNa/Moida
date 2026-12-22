import { HandError, type VerbContext } from '../hands';
import type { DeskMark } from './desk-aim';
import type { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';
import { DeskPolicy } from './desk-policy';
import type { DeskSight } from './desk-sight';
import type { DeskWindow } from './desk-watch';

// 좌표로 손대기 (V1 2026-12-22, docs/허브.md 5m장). 접근성 나무가 없는 앱(메신저 · 게임 엔진 · 그림으로 그린 화면)도 다룬다.
// 누르기 전에 그 점에 있는 앱을 읽어 막는 앱 · 범위 · 권한 · 사이트를 보고, 위험한 이름이면 그 컴퓨터의 사람에게 묻는다.
// 사람이 커서를 움직여도 다시 그 자리로 가서 누른다: 멈추는 길은 멈춤 단추와 단축키뿐이다

/** 커서가 미끄러지는 시간 (ms): 사람이 어디로 가는지 볼 만큼만 */
const GLIDE_MS = 250;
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

export type TouchKind = 'click' | 'double' | 'scroll';

export class DeskTouch {
  constructor(
    private readonly desk: DeskClient,
    private readonly sight: DeskSight,
    private readonly browser: DeskBrowser,
    private readonly marker: (mark: DeskMark) => void,
  ) {}

  /** 사진 속 (x, y)에 손댄다. on은 그 자리에 보이는 글 (모델이 읽은 것). 돌려주는 것은 손댄 앱 */
  async at(
    spot: { readonly x: number; readonly y: number; readonly on?: string; readonly dy?: number },
    kind: TouchKind,
    ctx: VerbContext,
    /** 이미 사람에게 물었다 (보내기) */
    asked = false,
  ): Promise<string> {
    const p = this.sight.place(spot.x, spot.y);
    const hit = (await this.desk.call('at', p, ctx.signal)) as DeskWindow & { name?: string };
    if (!hit.app) throw new HandError('not_found', '그 자리에 앱이 없어요');
    if (DeskPolicy.blocked(hit.app, hit.bundle))
      throw new HandError('secure', `${hit.app}은 다루지 않아요`);
    if (!ctx.allows(hit.app, 'write'))
      throw new HandError('out_of_scope', `${hit.app}은 권한 밖이에요`);
    await this.site(hit, ctx);
    if (kind !== 'scroll' && !asked) {
      const risky = [hit.name, spot.on].find(
        (n) => !!n && n.length <= NAME_MAX && DeskPolicy.riskyName(n),
      );
      if (risky && !(await ctx.ask(`"${risky}" 누르기`)))
        throw new HandError('declined', `"${risky}"를 거절했어요`);
    }
    const unit = process.platform === 'darwin' ? 'pt' : 'px';
    const box = { x: p.x - MARK, y: p.y - MARK, w: MARK * 2, h: MARK * 2, unit } as const;
    this.marker({ box, label: spot.on ?? '' });
    try {
      const act = { ...p, app: hit.app, do: kind, ms: GLIDE_MS, dy: spot.dy ?? 0 };
      await this.desk.call('point', act, ctx.signal);
    } finally {
      this.marker(null);
    }
    return hit.app;
  }

  /** 브라우저 창이면 지금 사이트가 스크립트의 sites 안인가. sites가 비었으면 주소를 읽지 않는다 */
  async site(w: DeskWindow, ctx: VerbContext): Promise<void> {
    if (w.window && !ctx.site(null)) await this.browser.guard(w, ctx);
  }

  /**
   * 묻지 않고 눌러도 되는 Enter인가: 모델이 검색이라고 한 짧은 한 줄이고, 프로그램을 실행하는 자리가 아닐 때만.
   * 나머지 Enter는 보내기일 수 있어 늘 묻는다 (원칙 7)
   */
  static searching(why: string, typed: string, app: string): boolean {
    return (
      why === 'search' &&
      typed.length > 0 &&
      typed.length <= NAME_MAX &&
      !typed.includes('\n') &&
      !LAUNCHERS.has(app.toLowerCase())
    );
  }
}
