import type { DeskBrowser } from '../desktop/desk-browser';
import type { DeskWindow } from '../desktop/desk-watch';
import type { FlightRun, PageEnd } from '../desktop/flight-run';
import { HandError, type VerbContext } from '../hands';
import { type IconLabel, LabelBook } from '../label-book';
import type { MapBook } from '../map-book';
import type { ChromeLink } from './chrome-link';
import { IconGuess, type PageMind } from './icon-guess';
import { PageActs } from './page-acts';
import { PageFlight } from './page-flight';
import { PageMap } from './page-map';
import type { PlanStep } from './page-plan';
import { PageTab } from './page-tab';
import { PageView } from './page-view';
import { PageLost, type PageWire } from './page-wire';

// Chrome 직접 연결로 할 수 있으면 하고, 아니면 null을 돌려줘 화면을 보는 길이 처음부터 한다 (docs/허브.md 8n장).
// 하다가 막히거나 탭이 닫히면 거기까지 한 것을 돌려주고 화면을 보는 길이 잇는다

/** 붙기를 기다리는 시간. 앱이 허용을 누르지 못하면 이 안에 사람이 누른다 (ms) */
const ALLOW_MS = 60_000;

export class PageWay {
  /** 그 주소에서 사람이 알려 준 아이콘 이름 (icon-teach.ts) */
  labels: (url: string) => readonly IconLabel[] = () => [];
  /** 짐작한 이름으로 눌러 일을 끝냈다: 다음에도 쓴다 */
  guessed: (label: IconLabel) => void = () => {};
  /** 이어서 할 동작을 앱 화면에 (page-plan.ts) */
  planned: (scriptId: string, steps: readonly PlanStep[]) => void = () => {};
  /** 이 컴퓨터의 사이트 지도 (page-map.ts) */
  maps: MapBook | null = null;
  /** 이름 없는 아이콘을 보는 모델 (icon-guess.ts) */
  eyes: PageMind | null = null;

  constructor(
    private readonly link: ChromeLink,
    private readonly mind: PageMind,
  ) {}

  /** 스위치가 켜져 있다 (붙지 못했으면 그 사람이 다시 누를 때까지 아니다) */
  get willing(): boolean {
    return this.link.willing;
  }

  /** 켜져 있고, 이 창이 직접 연결할 수 있는 Chrome인가 (다른 브라우저 · Canary는 아니다) */
  fits(w: DeskWindow, ctx: VerbContext): boolean {
    // 사람이 글과 상대를 정해 둔 답장(V5b)은 보내기 칸을 화면으로 확인하는 길로만 한다
    return this.willing && !ctx.sends && PageWay.chrome(w);
  }

  /** 꺼진 채 Chrome 일을 했다: 앱의 대화에서 시킨 일이면 그 대화에 켜기를 한 번 권한다 */
  offer(w: DeskWindow, ctx: VerbContext): void {
    if (ctx.chat && this.offers(ctx) && PageWay.chrome(w)) this.link.offer(ctx.chat);
  }

  /** 켜기를 권할 수 있는 대화인가. 대화를 모르는 일은 스크립트의 번호가 대신 온다 */
  offers(ctx: VerbContext): boolean {
    return this.link.fresh && !!ctx.chat && ctx.chat !== ctx.scriptId;
  }

  private static chrome(w: DeskWindow): boolean {
    return w.bundle
      ? w.bundle.toLowerCase() === 'com.google.chrome'
      : ['chrome', 'google chrome'].includes(w.app.toLowerCase());
  }

  async fly(
    w: DeskWindow,
    browser: DeskBrowser,
    run: FlightRun,
    wait: (ms: number) => Promise<unknown>,
    ctx: VerbContext,
  ): Promise<PageEnd | null> {
    const url = await browser.url(w, ctx.signal);
    if (!url || !/^https?:/.test(url)) return null;
    try {
      browser.check(url, ctx);
    } catch {
      // 범위 밖이면 화면을 보는 길이 정한 대로 거절하거나 다른 창으로 간다
      return null;
    }
    const wire = this.link.open ?? (await run.out.timed('person', () => this.allow(ctx)));
    ctx.signal.throwIfAborted();
    if (!wire) return null;
    const tab = await PageTab.find(wire, url, w.title).catch(() => null);
    if (!tab) return null;
    const view = new PageView(
      tab,
      wait,
      run.now,
      (at) => this.named(at),
      (at) => {
        try {
          browser.check(at, ctx);
          return true;
        } catch {
          return false;
        }
      },
    );
    const asks: VerbContext = {
      ...ctx,
      ask: (what, detail) => run.out.timed('person', () => ctx.ask(what, detail)),
    };
    const talk = this.mind.open();
    const map = new PageMap(this.maps, view, () => run.notes.here !== null);
    let refused: ReadonlySet<string> = new Set();
    const { goal, steps } = run.task;
    const said = [goal, ...steps.map((s) => s.do)].join('\n');
    try {
      const acts = new PageActs(view, w.app, browser, asks, wait, this.guessed, said);
      refused = acts.icons.no;
      return await new PageFlight(
        view,
        acts,
        talk,
        run,
        this.mind.model,
        asks,
        new IconGuess(this.eyes, view),
        (list) => this.planned(ctx.scriptId, list),
        map,
      ).fly();
    } catch (error) {
      const stuck = PageWay.lost(error);
      if (stuck === null || ctx.signal.aborted) throw error;
      return { done: false, stuck, model: this.mind.model };
    } finally {
      this.planned(ctx.scriptId, []);
      map.end(refused);
      talk.close();
      await view.tab.close();
      this.link.used();
    }
  }

  /** 알려 준 이름이 먼저고, 전에 그림을 보고 붙인 이름은 그다음 */
  private named(url: string): readonly IconLabel[] {
    const known = this.labels(url);
    const seen = this.maps?.icons(LabelBook.site(url)) ?? [];
    // 같은 이름이 둘이면 이름으로 누를 수 없다
    return [...known, ...seen.filter((s) => !known.some((k) => k.name === s.name))];
  }

  /** 붙기를 기다린다. 멈춤을 누르면 바로 그만둔다 */
  private allow(ctx: VerbContext): Promise<PageWire | null> {
    const stop = new Promise<null>((resolve) =>
      ctx.signal.addEventListener('abort', () => resolve(null), { once: true }),
    );
    return Promise.race([this.link.connect(ALLOW_MS, false), stop]);
  }

  /** 화면을 보는 길이 이을 수 있는 까닭. 아니면 null */
  private static lost(error: unknown): string | null {
    if (error instanceof PageLost) return `${error.message}. 마지막 동작이 됐는지 모릅니다`;
    // 범위 밖 사이트로 갔다: 화면을 보는 모델이 돌아오거나 다른 창으로 간다
    const away = ['out_of_scope', 'own_console'];
    return error instanceof HandError && away.includes(error.code) ? error.message : null;
  }
}
