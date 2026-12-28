import { HandError, type Verb, type VerbContext } from '../hands';
import type { PageWay } from '../page/page-way';
import type { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';
import { EarlyEyes, type Eyes } from './desk-eyes';
import { DeskFlight } from './desk-flight';
import { DeskNames } from './desk-names';
import type { DeskNotes } from './desk-notes';
import type { DeskOpen } from './desk-open';
import type { DeskOverview } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import type { DeskQuiet } from './desk-quiet';
import type { DeskSeat } from './desk-seat';
import type { DeskShelf } from './desk-shelf';
import type { DeskSight } from './desk-sight';
import type { DeskTouch } from './desk-touch';
import type { DeskWindow } from './desk-watch';
import type { DeskWays } from './desk-ways';
import type { FlightParts } from './flight-acts';
import { FlightPlace } from './flight-place';
import { FlightRun } from './flight-run';
import { PilotSteps } from './pilot-steps';
import type { PilotTask } from './pilot-task';

// 화면을 보며 끝까지 하기 (desktop.do, V1 2026-12-22, docs/허브.md 5m장). Moda는 목표를 한 번 맡기고,
// 이 앱 안의 빠른 모델이 "화면의 흐름 → 누르기 · 쓰기 → 바뀐 화면"을 되풀이한다. 앱은 동작하는 동안에도 생각하는 동안에도 화면을 지켜보고,
// 생각하는 사이 화면이 크게 바뀌었으면 그 답은 버리고 새 화면으로 다시 묻는다. 큰 모델이 한두 단계마다 다시 생각하지 않는다.
// 도는 동안 제어권은 Moda에 있다: 사람이 커서를 움직이거나 다른 창을 눌러도 하던 창으로 돌아가 이어 한다.
// 멈추는 길은 멈춤 단추 · 단축키(ctx.signal)다. 막히면(FlightPace) 다음 모델, 그래도 막히면 까닭과 화면을 Moda에게 돌려준다.
// 보내기는 받는 사람 · 글을 보여 주고 묻고, 화면이 바뀌면 그 허락은 다 쓴 것이다 (같은 글이 두 번 가지 않게)

type Args = Readonly<Record<string, unknown>>;

/** 시간을 적지 않았을 때 (초). 사람을 기다린 시간은 빼고 센다 */
const SECONDS = 180;

export class DeskPilot {
  /** Chrome 직접 연결 (8n장). 앱이 켤 때 준다 */
  page: PageWay | null = null;

  constructor(
    private readonly desk: DeskClient,
    private readonly eyes: Eyes | null,
    private readonly sight: DeskSight,
    private readonly touch: DeskTouch,
    private readonly overview: DeskOverview,
    private readonly shelf: DeskShelf,
    private readonly notes: DeskNotes,
    private readonly browser: DeskBrowser,
    /** 앞에서 하는가 뒤에서 하는가 (5i-3장) */
    private readonly where: {
      readonly quiet: DeskQuiet;
      readonly seat: DeskSeat;
      readonly opener: DeskOpen;
      readonly ways: DeskWays;
    },
    private readonly wait: (ms: number) => Promise<unknown>,
    /** 지금 다루는 창 (앱 화면 · 확인 창의 그림) */
    private readonly attach: (w: DeskWindow) => void,
    private readonly now = () => Date.now(),
  ) {}

  /** 데스크톱 손의 동작 둘: do(목표 하나를 끝까지) · point(마지막 screen 사진의 좌표로 한 번) */
  verbs(
    here: () => string | null,
    need: () => DeskWindow,
    after: (ctx: VerbContext) => Promise<void>,
  ): Record<'do' | 'point', Verb> {
    const ended = async <T>(run: Promise<T>, ctx: VerbContext): Promise<T> =>
      run.finally(() => after(ctx));
    const app = (args: Args) => (args.app === undefined ? null : DeskPolicy.app(args.app));
    return {
      do: {
        mode: 'write',
        once: true,
        ownerOnly: true,
        target: app,
        confirm: () => false,
        run: (args, ctx) => ended(this.run(DeskPilot.task(args), ctx), ctx),
      },
      point: {
        mode: 'write',
        target: here,
        confirm: () => false,
        run: async (args, ctx) => {
          const kind = args.do === 'double' || args.do === 'scroll' ? args.do : 'click';
          const spot = {
            x: Number(args.x),
            y: Number(args.y),
            on: typeof args.on === 'string' ? args.on : '',
            dy: typeof args.dy === 'number' ? args.dy : 600,
          };
          if (!Number.isFinite(spot.x + spot.y))
            throw new HandError('not_found', 'x · y는 마지막 screen 사진의 픽셀이에요');
          const { quiet, seat } = this.where;
          const behind = (await quiet.on(ctx)) ? need() : null;
          if (behind) await seat.check(behind, ctx);
          const { app } = await ended(this.touch.at(spot, kind, ctx, false, behind), ctx);
          return { app };
        },
      },
    };
  }

  private static task(args: Args): PilotTask {
    const text = (v: unknown, max: number) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
    const goal = text(args.goal, 2000);
    if (!goal) throw new HandError('not_found', 'goal이 없어요');
    if (args.app !== undefined && !DeskPolicy.app(args.app))
      throw new HandError('out_of_scope', '앱 이름만 열어요 (글자 · 숫자 · 공백 · _ -)');
    return {
      goal,
      steps: PilotSteps.read(args.steps),
      app: args.app === undefined ? null : DeskPolicy.app(args.app),
      url: args.url,
      tab: text(args.tab, 200),
      feature: text(args.feature, 40),
      until: text(args.until, 500),
      seconds: typeof args.seconds === 'number' ? args.seconds : SECONDS,
      monitor: Number.isInteger(args.monitor) ? Number(args.monitor) : null,
    };
  }

  private async run(task: PilotTask, ctx: VerbContext): Promise<Record<string, unknown>> {
    const eyes = this.eyes;
    if (!eyes?.ready)
      throw new HandError(
        'not_found',
        '이 컴퓨터에 화면을 볼 claude가 없어요 (Claude Code를 깔고 로그인). look · act로 직접 하세요',
        { done: false, why: 'no_answer', turns: 0 },
      );
    this.sight.forget();
    const run = new FlightRun(task, this.notes, ctx, this.now);
    // 직접 연결로 할 수 있으면 화면을 보는 모델은 필요해질 때 띄운다
    const early = this.page?.willing ? null : new EarlyEyes(eyes);
    try {
      const place = new FlightPlace(this.parts(), ctx);
      await run.out.timed('person', () => place.entering(task.app));
      const first = await this.shelf.start(task, ctx);
      // 부른 이름과 창의 앱 이름이 다를 수 있다 (탭 · 앱의 다른 이름)
      await run.out.timed('person', () => place.entering(first?.app ?? null));
      // 어느 앱의 일인지 모르면 사람의 화면 전체를 봐야 한다
      if (!first && (await place.on()))
        await run.out.timed('person', () => place.front('어느 창에서 할지 화면에서 찾아요'));
      run.page = await this.paged(first, run, ctx);
      return await new DeskFlight(this.parts(), early ?? eyes, run, ctx).fly(first);
    } finally {
      early?.close();
    }
  }

  /** 앞 창이 직접 연결한 Chrome의 페이지면 글로 본다. 아니면 null */
  private async paged(
    first: DeskWindow | null,
    run: FlightRun,
    ctx: VerbContext,
  ): Promise<FlightRun['page']> {
    const { page } = this;
    if (!page?.willing) return null;
    const w = first ?? ((await this.desk.call('front', {}, ctx.signal)) as DeskWindow | null);
    if (!w || !page.fits(w, ctx)) return null;
    this.attach(w);
    await run.notes.at(w);
    return page.fly(w, this.browser, run, this.wait, ctx);
  }

  private parts(): FlightParts {
    const { desk, sight, touch, overview, shelf, notes, wait, attach, now } = this;
    const names = new DeskNames(desk, wait);
    return { desk, sight, touch, names, overview, shelf, notes, ...this.where, wait, attach, now };
  }
}
