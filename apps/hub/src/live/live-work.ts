import { DeskPolicy } from '../desktop/desk-policy';
import { HandError, type VerbContext } from '../hands';
import { PageActs } from '../page/page-acts';
import type { PageAct } from '../page/page-answer';
import { PageLost } from '../page/page-wire';
import type { BlankBrowsers } from '../shot/blank-browser';
import { pageUrl } from '../shot/shot-address';
import type { Json } from './cdp-shapes';
import type { LiveFrame } from './live-cast';
import { LivePage, type LiveSize } from './live-page';
import type { LiveInput } from './live-press';
import type { Problem } from './problem';
import { ProblemEar } from './problem-ear';
import { ProblemList } from './problem-list';
import { SourceFinder } from './source-finder';
import { StepTape } from './step-tape';

/** 지금 화면을 쓰는 것 */
export type LiveBusy = 'open' | 'moda' | 'again';

export interface LiveDeps {
  readonly browsers: Pick<BlankBrowsers, 'start'>;
  readonly hide: (text: string) => string;
  /** 로그인한 Moida 서버의 주소 */
  readonly server: () => string | null;
  readonly changed: () => void;
  readonly frame: (frame: LiveFrame) => void;
}

/** Moda가 한 것의 결과 */
export interface LiveDid {
  readonly url: string;
  readonly did: readonly string[];
  /** 하다가 멈춘 까닭 */
  readonly stopped: string | null;
  readonly page: string;
  /** 아직 알리지 않은 문제 */
  readonly fresh: readonly Problem[];
  readonly photo: string | null;
}

const ACT_MS = 1200;
/** 누른 뒤 늦게 나는 오류까지 */
const AFTER_MS = 500;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// 개발 서버 하나와 그 화면에서 찾은 문제 (docs/허브.md 5d-10장). 한 번에 하나씩 한다: Moda가 누르는 동안 사람의 누름은 받지 않는다
export class LiveWork {
  readonly problems: ProblemList;
  busy: LiveBusy | null = null;
  error: string | null = null;
  used = Date.now();
  private page: LivePage | null = null;
  private watched = false;
  private line: Promise<unknown> = Promise.resolve();
  private readonly tape = new StepTape();
  /** 닫을 때 보던 곳 */
  private last = '/';
  /** 이 개발 서버에서는 삭제 · 보내기를 눌러도 된다고 사람이 답했다 */
  private trusted = false;

  constructor(
    public procId: string,
    readonly cwd: string,
    public origin: string,
    private readonly deps: LiveDeps,
  ) {
    this.problems = new ProblemList(
      () => this.page?.photo(true) ?? Promise.resolve(null),
      deps.changed,
    );
  }

  get open(): boolean {
    return this.page !== null;
  }

  get url(): string | null {
    return this.page?.url || null;
  }

  get size(): LiveSize {
    return this.page?.size ?? 'desk';
  }

  get dialog(): { readonly type: string; readonly message: string } | null {
    return this.page?.tab.dialog ?? null;
  }

  /** 앱이 보고 있나 */
  watch(on: boolean): void {
    this.watched = on;
    this.page?.cast.watch(on);
  }

  get seen(): boolean {
    return this.watched;
  }

  drawn(n: number): void {
    this.page?.cast.drawn(n);
  }

  /** 사람이 주소를 열거나 새로 고친다 */
  show(path: string | null, size: LiveSize | null): Promise<void> {
    return this.alone('open', async () => {
      const signal = AbortSignal.timeout(60_000);
      const page = await this.ready(signal);
      if (size && size !== page.size) await page.resize(size);
      if (path !== null || size === null || !page.url)
        await this.go(page, path ?? (page.url ? page.path : this.last), signal);
    });
  }

  input(i: LiveInput): void {
    this.used = Date.now();
    if (this.busy === null) this.page?.hands.input(i);
  }

  async back(): Promise<void> {
    if (this.busy === null) await this.page?.back();
  }

  async answer(ok: boolean): Promise<void> {
    const tab = this.page?.tab;
    if (tab?.dialog) await tab.reply(ok);
    this.deps.changed();
  }

  /** Moda가 열고 누른다 */
  use(
    want: {
      readonly path: string | null;
      readonly size: LiveSize | null;
      readonly acts: readonly PageAct[];
      readonly photo: boolean;
    },
    ctx: VerbContext,
  ): Promise<LiveDid> {
    return this.alone('moda', async () => {
      const page = await this.ready(ctx.signal);
      if (want.size && want.size !== page.size) await page.resize(want.size);
      if (want.path !== null || !page.url) await this.go(page, want.path ?? '/', ctx.signal);
      const did: string[] = [];
      const stopped = await this.press(page, want.acts, ctx, did);
      await page.view.settled(ACT_MS, ctx.signal);
      await pause(AFTER_MS);
      return {
        url: page.url,
        did,
        stopped,
        page: page.view.show(),
        fresh: await this.problems.fresh(),
        photo: want.photo ? await page.photo(false) : null,
      };
    });
  }

  /**
   * 고친 뒤 같은 순서로 다시 눌러 본다. 같은 페이지에서 열기만 해도 나던 것들도 함께 확인된다.
   * ctx가 없으면 앱에서 사람이 누른 것이라 묻지 않는다
   */
  again(problem: Problem, ctx: VerbContext | null): Promise<void> {
    return this.alone('again', async () => {
      const signal = ctx?.signal ?? AbortSignal.timeout(60_000);
      if (problem.long) {
        this.problems.unsure(problem, '누른 것이 많아 순서를 다 적지 못했어요');
        return;
      }
      const page = await this.ready(signal);
      const from = this.problems.mark();
      await this.go(page, problem.path, signal);
      for (const step of problem.steps) {
        if (ctx && step.kind === 'press' && DeskPolicy.riskyName(step.name))
          if (!(await this.may(`"${step.name}" 누르기`, ctx)))
            throw new HandError('declined', `"${step.name}"를 거절했어요`);
        if (page.tab.dialog?.type === 'alert') await page.tab.reply(true);
        const stuck = page.tab.dialog
          ? '페이지의 확인 창이 떠서 멈췄어요'
          : await page.hands.replay(step, signal);
        if (stuck) {
          this.problems.unsure(problem, stuck);
          return;
        }
        await page.calm(signal, ACT_MS, 200);
      }
      await page.calm(signal, 5000);
      await pause(AFTER_MS);
      await this.problems.settle(problem, from);
    });
  }

  async close(): Promise<void> {
    const { page } = this;
    if (page?.url) this.last = page.path;
    this.page = null;
    await page?.close();
    this.deps.changed();
  }

  /** 앞의 것이 끝난 뒤에 하나씩 */
  private alone<T>(busy: LiveBusy, job: () => Promise<T>): Promise<T> {
    const next = this.line.then(async () => {
      this.used = Date.now();
      this.busy = busy;
      this.error = null;
      this.deps.changed();
      try {
        const out = await job();
        if (this.page?.strayed) this.error = '개발 서버 밖의 주소로 옮겨 가려고 해서 열지 않았어요';
        return out;
      } catch (error) {
        const known =
          error instanceof PageLost
            ? new HandError('timeout', '페이지가 답하지 않아요. 다시 열어 주세요')
            : error;
        this.error = known instanceof HandError ? known.message : '화면을 열지 못했어요';
        throw known;
      } finally {
        this.busy = null;
        this.used = Date.now();
        this.deps.changed();
      }
    });
    this.line = next.catch(() => {});
    return next;
  }

  private async ready(signal: AbortSignal): Promise<LivePage> {
    if (this.page) return this.page;
    // Moida 자신을 만드는 중이어도 로그인해 쓰는 그 서버의 승인은 사람이 직접 누른다
    const server = URL.parse(this.deps.server() ?? '');
    if (server && server.host === new URL(this.origin).host)
      throw new HandError('own_console', '로그인한 Moida 서버의 화면은 사람이 직접 눌러요');
    const ear = new ProblemEar(
      new SourceFinder(this.cwd, this.origin),
      this.cwd,
      this.deps.hide,
      (heard) => this.problems.take(heard, this.tape),
    );
    const page: LivePage = await LivePage.open(
      this.deps.browsers,
      this.origin,
      {
        event: (method: string, params: Json) => ear.heard(method, params),
        step: (payload) => this.tape.take(payload),
        frame: this.deps.frame,
        changed: this.deps.changed,
        gone: () => {
          if (this.page !== page) return;
          this.page = null;
          this.error = '화면을 보이던 브라우저가 꺼졌어요. 다시 열어 주세요';
          this.deps.changed();
        },
      },
      signal,
    );
    this.page = page;
    page.cast.watch(this.watched);
    return page;
  }

  private async go(page: LivePage, path: string, signal: AbortSignal): Promise<void> {
    const url = pageUrl(this.origin, path);
    this.tape.start(`${url.pathname}${url.search}${url.hash}`);
    const from = this.problems.mark();
    await page.go(url.href, signal);
    await this.problems.opened(this.tape.path, from);
  }

  private async press(
    page: LivePage,
    acts: readonly PageAct[],
    ctx: VerbContext,
    did: string[],
  ): Promise<string | null> {
    if (acts.length === 0) return null;
    await page.view.settled(ACT_MS, ctx.signal);
    const here: VerbContext = {
      ...ctx,
      allows: () => true,
      site: (url) => URL.parse(url ?? '')?.origin === this.origin,
      ask: (what) => this.may(what, ctx),
    };
    const guard = {
      check: (url: string) => {
        if (!here.site(url)) throw new HandError('out_of_scope', '개발 서버 밖의 주소예요');
      },
      console: () => {},
    };
    const hand = new PageActs(page.view, '개발 서버', guard, here, pause);
    for (const act of acts)
      try {
        did.push((await hand.one(act)).text);
        if (act !== acts.at(-1)) await page.view.settled(ACT_MS, ctx.signal);
      } catch (error) {
        if (!(error instanceof HandError) || error.code === 'declined') throw error;
        return error.message;
      }
    return null;
  }

  /** 되돌리기 어려운 것은 개발 서버마다 한 번 묻는다: 개발용 자료인지는 사람만 안다 */
  private async may(what: string, ctx: VerbContext): Promise<boolean> {
    if (this.trusted) return true;
    const host = new URL(this.origin).host;
    this.trusted = await ctx.ask(
      `개발 서버(${host})에서 ${what}. 허락하면 이 서버가 꺼질 때까지 삭제 · 보내기도 묻지 않고 눌러요`,
    );
    return this.trusted;
  }
}
