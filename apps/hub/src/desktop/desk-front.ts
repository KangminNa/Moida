import { HandError, type Verb, type VerbContext } from '../hands';
import { DeskFail } from './desk-client';
import type { DeskQuiet } from './desk-quiet';
import type { DeskWindow } from './desk-watch';
import type { DeskWays } from './desk-ways';

// 동작 하나씩 할 때도 뒤에서 되지 않으면 스스로 창을 앞으로 가져와 그 자리에서 다시 한다 (2026-12-28, docs/허브.md 5i-4장).
// 어느 앱이 뒤에서 되는지는 사람도 Moda도 몰라도 된다. 가져온 뒤에는 그 스크립트가 끝날 때까지 앞에서 하고,
// 사람이 다른 창을 앞에 두면 그 창으로 돌아가 이어 한다. background=on(앞으로 가져오지 말라)이면 needs_front 그대로다.
// 끝까지 하기(desktop.do)는 스스로 한다 (flight-place.ts)

export class DeskFront {
  /** 창을 가져온 스크립트 */
  private taken: string | null = null;

  constructor(
    private readonly quiet: DeskQuiet,
    private readonly ways: DeskWays,
    private readonly current: () => DeskWindow | null,
    /** 그 창을 앞으로 */
    private readonly use: (w: DeskWindow, ctx: VerbContext) => Promise<unknown>,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  all(verbs: Readonly<Record<string, Verb>>): Record<string, Verb> {
    return Object.fromEntries(
      Object.entries(verbs).map(([name, v]) => [name, v.once ? v : this.verb(name, v)]),
    );
  }

  private verb(name: string, v: Verb): Verb {
    return {
      ...v,
      run: async (args, raw) => {
        const ctx = DeskFront.askedOnce(raw);
        if (v.mode === 'write') await this.before(ctx);
        try {
          return await v.run(args, ctx);
        } catch (error) {
          if (!DeskFront.behind(error) || ctx.background === 'on' || !(await this.quiet.on(ctx)))
            throw error;
          const w = this.current();
          if (w && error instanceof DeskFail && error.whole) this.ways.fails(w.app);
          // 데스크톱을 옮길 때는 하던 창으로 돌아갈 까닭이 없다
          await this.take(ctx, name === 'desktop' ? null : w);
          return v.run(args, ctx);
        }
      },
    };
  }

  /** 손대기 전: 뒤에서 되지 않던 앱이면 바로 가져오고, 이미 가져왔으면 그 창으로 돌아간다 */
  private async before(ctx: VerbContext): Promise<void> {
    const w = this.current();
    if (!w || ctx.background === 'on') return;
    if (this.taken === ctx.scriptId) await this.use(w, ctx);
    else if (this.ways.broken(w.app) && (await this.quiet.on(ctx))) await this.take(ctx, w);
  }

  private async take(ctx: VerbContext, w: DeskWindow | null): Promise<void> {
    await this.quiet.take(ctx, this.wait);
    this.taken = ctx.scriptId;
    if (w) await this.use(w, ctx);
  }

  /** 앞으로 가져오면 될 실패인가. 뒤에서 검게만 찍히는 창(whole)도 */
  private static behind(error: unknown): boolean {
    if (!(error instanceof HandError)) return false;
    return error.code === 'needs_front' || (error instanceof DeskFail && error.whole);
  }

  /** 다시 하는 동작이 이미 허락한 것을 또 묻지 않게 */
  private static askedOnce(ctx: VerbContext): VerbContext {
    const yes = new Set<string>();
    return {
      ...ctx,
      ask: async (what) => {
        if (yes.has(what)) return true;
        const ok = await ctx.ask(what);
        if (ok) yes.add(what);
        return ok;
      },
    };
  }
}
