import { realpathSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { HandError, type VerbContext } from '../hands';
import { readPage } from '../page/page-answer';
import type { SecretMask } from '../secret-mask';
import type { ShellProcs } from '../shell/shell-procs';
import { BlankBrowsers } from '../shot/blank-browser';
import { devServer } from '../shot/dev-server';
import { servedAt } from '../shot/shot-address';
import type { LiveFrame } from './live-cast';
import type { LivePress } from './live-press';
import { type LiveView, problemLine, problemRow } from './live-view';
import { type LiveDid, LiveWork } from './live-work';

type Args = Readonly<Record<string, unknown>>;

/** 도구의 답에만 붙이는 것. 스크립트의 기록(서버)에는 싣지 않는다 */
export interface LiveHeld {
  readonly text: string;
  readonly photos: readonly string[];
}

export interface LiveOut {
  tell(view: LiveView): void;
  frame(frame: LiveFrame): void;
}

/** 함께 열어 두는 브라우저 수와, 쓰지 않으면 닫는 시간 */
const OPEN_MAX = 2;
const IDLE_MS = 20 * 60_000;
/** 막 켠 개발 서버를 기다리는 시간 */
const FIRST_MS = 60_000;
const WHY_MAX = 160;
const PATH_MAX = 300;
const HELD = 10;

const within = (folder: string, path: string): boolean => {
  const inner = relative(folder, path);
  return (
    inner === '' ||
    (!inner.startsWith(`..${sep}`) && inner !== '..' && !/^([A-Za-z]:|[\\/])/.test(inner))
  );
};
const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

// 브라우저와 코드를 함께 보며 문제 찾기 (docs/허브.md 5d-10장). 작업이 켠 개발 서버의 화면을 창 없는 브라우저로 열어 두고
// 앱의 사람과 Moda가 같은 화면을 쓴다. 여기서 난 오류는 저장소의 줄까지 찾아 둔다
export class LiveDesk {
  private readonly works: LiveWork[] = [];
  private readonly browsers = new BlankBrowsers();
  private readonly held = new Map<string, LiveHeld>();
  private seen: {
    readonly chatId: string;
    readonly copy: string | null;
    readonly dir: string | null;
    show: boolean;
  } | null = null;
  private readonly timer: NodeJS.Timeout;
  private telling = false;
  /** 이 자리의 개발 서버를 찾는 중 */
  private finding: unknown = null;

  constructor(
    private readonly procs: Pick<ShellProcs, 'said' | 'cwdOf' | 'under'>,
    private readonly mask: SecretMask,
    private readonly server: () => string | null,
    private readonly out: LiveOut,
  ) {
    this.timer = setInterval(() => this.rest(), 60_000);
    this.timer.unref?.();
  }

  /** shell.page { proc_id, path?, size?, do?, photo?, port? } */
  async use(args: Args, ctx: VerbContext): Promise<unknown> {
    const path = typeof args.path === 'string' ? args.path.trim() : null;
    if ((path?.length ?? 0) > PATH_MAX) throw new HandError('not_found', '경로가 너무 길어요');
    const acts = args.do === undefined ? [] : readPage(JSON.stringify({ do: args.do }))?.acts;
    if (!acts)
      throw new HandError(
        'not_found',
        'do는 [{"press": 3}, {"fill": [{"n": 2, "text": "글"}]}, {"choose": {"n": 4, "text": "항목"}}, {"key": "Enter"}] 모양이에요',
      );
    const size = args.size === 'desk' || args.size === 'phone' ? args.size : null;
    const work = await this.workOf(String(args.proc_id), args.port, ctx.signal);
    const did = await work.use({ path, size, acts, photo: args.photo === true }, ctx);
    this.hold(ctx.scriptId, this.told(work, did));
    return {
      url: did.url,
      did: did.did.length,
      problems: work.problems.all.filter((p) => p.state !== 'fixed').length,
      ...(did.stopped ? { stopped: true } : {}),
    };
  }

  /** shell.problems { proc_id, id?, why?, again? } */
  async review(args: Args, ctx: VerbContext): Promise<unknown> {
    const work = await this.workOf(String(args.proc_id), undefined, ctx.signal);
    const one = typeof args.id === 'number' ? work.problems.get(args.id) : null;
    if (args.id !== undefined && !one)
      throw new HandError('not_found', `그런 문제가 없어요: ${String(args.id)}`);
    if (one && typeof args.why === 'string' && args.why.trim())
      one.why = this.mask.hide(args.why.replace(/\s+/g, ' ').trim()).slice(0, WHY_MAX);
    if (args.again === true) {
      if (!one) throw new HandError('not_found', '다시 눌러 볼 문제의 id를 적어요');
      await work.again(one, ctx);
    }
    await work.problems.settled();
    for (const p of work.problems.all) p.told = true;
    this.tell();
    const photos = args.again === true && one?.after ? [one.after] : [];
    const list = work.problems.all.map((p) => problemLine(p, work.cwd));
    this.hold(ctx.scriptId, { text: JSON.stringify({ problems: list }), photos });
    return {
      problems: list.length,
      left: list.filter((p) => p.state !== 'fixed').length,
      ...(args.again === true ? { again: one?.state } : {}),
    };
  }

  folderOf(procId: string): string | null {
    return this.procs.cwdOf(procId);
  }

  /** 방금 그 스크립트가 본 것. 한 번만 준다 */
  taken(scriptId: string): LiveHeld | null {
    const held = this.held.get(scriptId) ?? null;
    this.held.delete(scriptId);
    return held;
  }

  /** 앱의 탭에서 누른 것. dir은 look이 보는 작업의 폴더 */
  async press(p: LivePress, dir: string | null): Promise<void> {
    if (p.act === 'look') {
      this.watching(false);
      this.seen = { chatId: p.chatId, copy: p.copy, dir: dir && real(dir), show: p.show };
      const work = this.here();
      if (work) this.watching(p.show);
      this.tell();
      if (p.show && !work?.open) await this.first();
      return;
    }
    const work = this.here();
    if (!work) return p.act === 'open' ? this.first() : undefined;
    try {
      if (p.act === 'open') await work.show(p.path, p.size);
      else if (p.act === 'back') await work.back();
      else if (p.act === 'dialog') await work.answer(p.ok);
      else if (p.act === 'drop') work.problems.drop(p.id);
      else if (p.act === 'drawn') work.drawn(p.n);
      else if (p.act === 'again') {
        const one = work.problems.get(p.id);
        if (one) await work.again(one, null);
      } else work.input(p);
    } catch (error) {
      // 까닭은 work.error로 화면에 보인다
      if (!(error instanceof HandError)) console.warn(`허브: 화면을 열지 못했어요 (${error})`);
    }
  }

  /** 도는 명령이 바뀌었다: 꺼진 개발 서버의 화면은 닫는다. 찾은 문제는 남긴다 */
  changed(): void {
    for (const work of this.works)
      if (work.open && this.procs.said(work.procId) === null) void work.close();
    this.tell();
    if (this.seen?.show && !this.here()?.open) void this.first();
  }

  close(): void {
    clearInterval(this.timer);
    this.browsers.closeAll();
  }

  /** 탭을 보고 있는데 연 화면이 없다: 켜진 개발 서버가 있으면 연다. 막 켰으면 주소를 낼 때까지 기다린다 */
  private async first(): Promise<void> {
    const { seen } = this;
    if (!seen?.dir || this.finding === seen) return;
    this.finding = seen;
    const not = new Set<string>();
    const until = Date.now() + FIRST_MS;
    while (this.seen === seen && !this.here()?.open && Date.now() < until) {
      const running = this.procs.under(seen.dir);
      if (running.length === 0) break;
      for (const procId of running) {
        const [origin] = servedAt(this.procs.said(procId) ?? '');
        if (!origin || not.has(origin)) continue;
        const page = await LiveDesk.page(origin);
        if (page === false) not.add(origin);
        if (!page) continue;
        if (this.seen === seen && !this.here()?.open) {
          const work = this.make(procId, origin);
          this.watching(seen.show);
          await work.show(null, null).catch(() => not.add(origin));
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    if (this.finding === seen) this.finding = null;
    this.tell();
  }

  /** 화면을 주는 서버인가 (API 서버가 아니라). 오류 화면(5xx)도 화면이다. 아직 답하지 않으면 null */
  private static page(origin: string): Promise<boolean | null> {
    return fetch(origin, {
      headers: { accept: 'text/html' },
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    }).then(
      (res) => {
        void res.body?.cancel().catch(() => {});
        if (res.status >= 300 && res.status < 400) return true;
        const html = /text\/html/.test(res.headers.get('content-type') ?? '');
        return html && (res.status < 400 || res.status >= 500);
      },
      () => null,
    );
  }

  private async workOf(procId: string, port: unknown, signal: AbortSignal): Promise<LiveWork> {
    const known = this.works.find((w) => w.procId === procId);
    if (known && this.procs.said(procId) !== null && port === undefined) return known;
    const { origin } = await devServer(this.procs, procId, port, signal);
    const work = this.make(procId, origin);
    if (work === this.here() && this.seen) this.watching(this.seen.show);
    return work;
  }

  /** 껐다 켠 개발 서버면 앞에서 찾은 문제를 이어 갖는다 */
  private make(procId: string, origin: string): LiveWork {
    const cwd = this.procs.cwdOf(procId) ?? '';
    const known = this.works.find(
      (w) => w.procId === procId || (w.cwd === cwd && this.procs.said(w.procId) === null),
    );
    if (known) {
      if (known.origin !== origin && known.open) void known.close();
      known.procId = procId;
      known.origin = origin;
      return known;
    }
    const work: LiveWork = new LiveWork(procId, cwd, origin, {
      browsers: this.browsers,
      hide: (text) => this.mask.hide(text),
      server: this.server,
      changed: () => this.tell(),
      frame: (frame) => {
        if (work.seen) this.out.frame(frame);
      },
    });
    this.works.push(work);
    const open = this.works.filter((w) => w.open && !w.seen && w.busy === null);
    if (open.length >= OPEN_MAX) void open.sort((a, b) => a.used - b.used)[0]?.close();
    return work;
  }

  /** 보고 있는 작업의 폴더에서 켠 것. 여럿이면 마지막에 쓴 것 */
  private here(): LiveWork | null {
    const dir = this.seen?.dir;
    if (!dir) return null;
    const mine = this.works.filter((w) => within(dir, real(w.cwd)));
    return mine.sort((a, b) => b.used - a.used)[0] ?? null;
  }

  private watching(on: boolean): void {
    for (const w of this.works) w.watch(false);
    if (on) this.here()?.watch(true);
  }

  /** 오래 쓰지 않은 화면을 닫는다 */
  private rest(): void {
    for (const w of this.works)
      if (w.open && !w.seen && w.busy === null && Date.now() - w.used > IDLE_MS) void w.close();
  }

  /** 잇달아 바뀌면 모아서 한 번 */
  private tell(): void {
    if (!this.seen || this.telling) return;
    this.telling = true;
    setImmediate(() => {
      this.telling = false;
      if (this.seen) this.out.tell(this.view());
    });
  }

  private view(): LiveView {
    const { chatId = '', copy = null, dir = null } = this.seen ?? {};
    const work = this.here();
    const on = work !== null && this.procs.said(work.procId) !== null;
    const other =
      !on && dir
        ? this.procs.under(dir).some((id) => servedAt(this.procs.said(id) ?? '').length > 0)
        : false;
    return {
      chatId,
      copy,
      ready: on || other,
      open: work?.open ?? false,
      url: work?.url ?? null,
      size: work?.size ?? 'desk',
      busy: work?.busy ?? null,
      error: work?.error ?? null,
      dialog: work?.dialog ?? null,
      problems: (work?.problems.all ?? []).map((p) => problemRow(p, dir ?? work?.cwd ?? '')),
    };
  }

  private told(work: LiveWork, did: LiveDid): LiveHeld {
    const head = {
      url: did.url,
      did: did.did,
      ...(did.stopped ? { stopped: did.stopped } : {}),
      problems: did.fresh.map((p) => problemLine(p, work.cwd)),
    };
    return {
      text: `${JSON.stringify(head)}\n\n${this.mask.hide(did.page)}`,
      photos: did.photo ? [did.photo] : [],
    };
  }

  private hold(scriptId: string, held: LiveHeld): void {
    this.held.set(scriptId, held);
    const oldest = this.held.keys().next().value;
    if (this.held.size > HELD && oldest !== undefined) this.held.delete(oldest);
  }
}
