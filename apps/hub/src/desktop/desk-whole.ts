import { HandError, type Verb, type VerbContext } from '../hands';
import type { IconTeach } from '../page/icon-teach';
import type { PageWay } from '../page/page-way';
import type { SiteApis } from '../site/site-apis';
import type { DeskMark } from './desk-aim';
import type { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';
import type { Eyes } from './desk-eyes';
import { DeskNotes } from './desk-notes';
import type { DeskOpen } from './desk-open';
import type { DeskOverview } from './desk-overview';
import { DeskPhotos } from './desk-photos';
import { DeskPilot, type PilotAfter } from './desk-pilot';
import { DeskPoint } from './desk-point';
import { DeskQuiet } from './desk-quiet';
import type { DeskSeat } from './desk-seat';
import { DeskShelf } from './desk-shelf';
import { DeskSight } from './desk-sight';
import { DeskTabs } from './desk-tabs';
import { DeskTouch } from './desk-touch';
import type { DeskWatch, DeskWindow } from './desk-watch';
import type { DeskWays } from './desk-ways';

// 창 하나에 붙지 않는 동작 (docs/허브.md 8k · 5m장): 화면 전체 · 설치된 앱 · 데스크톱 옮기기(H4e, 손 전체의 읽기 권한으로),
// 화면의 흐름을 보며 하기 do · 좌표로 누르기 point (V1)

type Args = Readonly<Record<string, unknown>>;
type Asked = [args: Args, ctx: VerbContext, check: (url: string) => void];

export class DeskWhole {
  private readonly sight: DeskSight;
  private readonly pilot: DeskPilot;
  private readonly tabs: DeskTabs;
  private readonly touch: DeskTouch;
  readonly photos: DeskPhotos;
  private sites: SiteApis | null = null;
  private icons: IconTeach | null = null;
  /** 앱별 사용법 (V3b): 서버에 붙으면 앱이 책을 준다 */
  readonly notes: DeskNotes;

  constructor(
    private readonly parts: {
      readonly desk: DeskClient;
      readonly overview: DeskOverview;
      readonly browser: DeskBrowser;
      readonly opener: DeskOpen;
    },
    private readonly hand: {
      readonly watch: DeskWatch;
      readonly quiet: DeskQuiet;
      readonly seat: DeskSeat;
      readonly ways: DeskWays;
      readonly wait: (ms: number) => Promise<unknown>;
      readonly marker: (mark: DeskMark) => void;
      readonly eyes: Eyes | null;
    },
    private readonly attach: (w: DeskWindow) => void,
  ) {
    const { desk, overview, browser, opener } = parts;
    this.tabs = new DeskTabs(desk, browser, hand.wait);
    this.sight = new DeskSight(desk, overview, hand.wait);
    this.photos = new DeskPhotos(desk, this.sight);
    this.touch = new DeskTouch(desk, this.sight, browser, hand.marker);
    this.notes = new DeskNotes(browser, this.tabs, this.sight);
    this.pilot = new DeskPilot(
      desk,
      hand.eyes,
      this.sight,
      this.touch,
      overview,
      new DeskShelf(overview, opener, this.tabs),
      this.notes,
      browser,
      { quiet: hand.quiet, seat: hand.seat, opener, ways: hand.ways },
      hand.wait,
      attach,
    );
  }

  /** Chrome 직접 연결을 쓴다 (8n장). 배운 읽기 API(8o장) · 아이콘 이름(8n-2장)도 그 연결로 한다 */
  direct(page: PageWay, sites: SiteApis | null = null, icons: IconTeach | null = null): void {
    this.pilot.page = page;
    this.icons = icons;
    this.sites = sites;
  }

  /** 끝난 뒤 사람이 고치는 것을 듣는 곳 (8r-3장) */
  get after(): PilotAfter | null {
    return this.pilot.after;
  }

  set after(after: PilotAfter | null) {
    this.pilot.after = after;
  }

  /** 배운 읽기 API (8o장) · 아이콘 이름 (8n-2장): 그 사람의 로그인 · 책을 쓰므로 남이 시킨 일에는 없다 */
  private owned<T>(part: () => T | null, run: (part: T, ...rest: Asked) => Promise<unknown>): Verb {
    return {
      mode: 'read',
      ownerOnly: true,
      target: () => null,
      confirm: () => false,
      run: (args, ctx) => {
        const one = part();
        if (!one) throw new HandError('no_hand', '이 컴퓨터에는 Chrome 직접 연결이 없어요');
        return run(one, args, ctx, (url) => this.parts.browser.check(url, ctx));
      },
    };
  }

  /** Moida의 화면이면 실패 (새것 확인 8p장) */
  notConsole(url: string): void {
    this.parts.browser.console(url);
  }

  verbs(current: () => DeskWindow | null, need: () => DeskWindow): Record<string, Verb> {
    const here = () => current()?.app ?? null;
    const { overview, opener } = this.parts;
    const { tabs } = this;
    const { watch, quiet } = this.hand;
    const after = async (ctx: VerbContext) => {
      watch.clear();
      if (!(await quiet.on(ctx))) quiet.touched();
    };
    const whole = (run: (args: Args, ctx: VerbContext) => Promise<unknown>): Verb => ({
      mode: 'read',
      target: () => null,
      confirm: () => false,
      run,
    });
    return {
      screen: whole(async (args, ctx) => {
        const out = await overview.screen(args, ctx);
        const kept = await this.photos.keep(out, null, ctx);
        const note = await this.notes.about(args.app, out.windows, ctx);
        const windows = await tabs.onto(out.windows, ctx);
        return { ...out, ...kept, windows, ...(note ? { note } : {}) };
      }),
      ...tabs.verbs(
        here,
        need,
        async (args, ctx) => {
          if (args.id !== undefined) {
            const pick = await overview.pick(args, ctx);
            await opener.use(pick, ctx);
            this.attach(pick);
          }
          return { w: need(), quiet: await quiet.on(ctx) };
        },
        async (w, behind, ctx) => {
          this.attach(w);
          if (behind) return;
          await watch.mark(ctx);
          quiet.touched();
        },
      ),
      apps: whole((args, ctx) => overview.apps(args, ctx)),
      'site.learn': this.owned(
        () => this.sites,
        (sites, ...rest) => sites.learn(...rest),
      ),
      'site.call': this.owned(
        () => this.sites,
        (sites, ...rest) => sites.call(...rest),
      ),
      'site.teach': this.owned(
        () => this.icons,
        (icons, ...rest) => icons.teach(...rest),
      ),
      desktop: whole(async (args, ctx) => {
        if (await quiet.on(ctx)) throw DeskQuiet.front('데스크톱 옮기기');
        const out = await overview.go(args, ctx);
        watch.clear();
        return out;
      }),
      // 커서 자리를 잊는다: 다음 동작이 이 손이 옮긴 커서를 사람 손으로 오해하지 않게
      do: this.pilot.verb(after),
      point: new DeskPoint(this.sight, this.photos, this.touch, {
        ...this.hand,
        opener,
        attach: this.attach,
        current,
        need,
        after,
      }).verb(),
    };
  }

  forget(): void {
    this.sight.forget();
  }
}
