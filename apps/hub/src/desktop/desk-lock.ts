import { HandError, type Verb, type VerbContext } from '../hands';
import type { PageWay } from '../page/page-way';
import type { DeskBrowser } from './desk-browser';
import type { DeskQuiet } from './desk-quiet';
import type { FlightRun } from './flight-run';

// 화면이 잠긴 동안 (docs/허브.md 8r장). 잠긴 화면에서는 창을 보거나 누르는 일이 OS마다 되기도 하고 안 되기도 한다.
// 두 OS 모두 되는 것은 이미 이어진 Chrome뿐이라 그 일만 하고, 나머지는 잠금을 풀면 하도록 바로 끝낸다 (auto/held-sends.ts)

/** Chrome 직접 연결로 하고, 화면을 보지 않는 동작 */
const PAGE = /^(do$|site\.)/;

export class DeskLock {
  constructor(
    private readonly quiet: DeskQuiet,
    /** Moda가 누르기 시작한다 (8r-3장) */
    private readonly acts: () => void = () => {},
  ) {}

  static error(why = '화면이 잠겨 있어요', output?: unknown): HandError {
    return new HandError('locked', why, output);
  }

  all(verbs: Readonly<Record<string, Verb>>): Record<string, Verb> {
    return Object.fromEntries(
      Object.entries(verbs).map(([name, v]) => [name, PAGE.test(name) ? v : this.verb(v)]),
    );
  }

  private verb(v: Verb): Verb {
    return {
      ...v,
      run: async (args, ctx) => {
        if (await this.quiet.locked(ctx.signal)) throw DeskLock.error();
        if (v.mode === 'write') this.acts();
        return v.run(args, ctx);
      },
    };
  }

  /** 잠긴 화면 뒤에서 목표 하나를 끝까지: 이미 이어진 Chrome으로만 */
  static async fly(
    page: PageWay | null,
    run: FlightRun,
    browser: DeskBrowser,
    wait: (ms: number) => Promise<unknown>,
    ctx: VerbContext,
  ): Promise<Record<string, unknown>> {
    const end = (await page?.away(run, browser, wait, ctx)) ?? null;
    if (!end) throw DeskLock.error();
    run.page = end;
    run.notes.end(end.done, run.turns, run.out.used());
    run.routine.end(end.done, run.reading.delivered);
    const out = run.out.view(null, {
      app: 'chrome',
      site: run.notes.site || null,
      reading: { ...run.reading.view(), ...run.steps.view(), ...run.routine.view() },
      way: 'page',
      ...end,
      turns: run.turns,
    });
    if (end.done) return out;
    throw DeskLock.error(`화면이 잠겨 있어 여기까지만 했어요 (${end.stuck ?? '막혔어요'})`, out);
  }
}
