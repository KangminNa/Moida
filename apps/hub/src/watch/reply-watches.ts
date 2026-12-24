import type { DeskClient } from '../desktop/desk-client';
import type { DeskWindowFull } from '../desktop/desk-overview';
import { DeskPolicy } from '../desktop/desk-policy';
import { LocalRefusal, LocalScripts } from '../local/local-scripts';
import type { Permits } from '../permits';
import type { Envelope, UpType } from '../protocol';
import { samePerson } from './chat-lines';
import type { ChatReader } from './chat-reader';
import { ReplyWatch } from './reply-watch';
import type { SendResult } from './watch-plan';
import { WatchSend } from './watch-send';

// 이 컴퓨터가 지켜보는 대화창들 (V5b, docs/허브.md 5z-3장). pc_watch가 더하고 앱 화면 · 세션 · 멈춤이 뺀다.
// 서버에는 어느 앱의 누구를 어떤 모습으로 지켜보는지만 간다 (watch.state). 읽은 말 · 쓴 답은 가지 않는다.
// 앱이 꺼지면 모두 잊는다: 다시 켜졌을 때 몰래 이어 보지 않는다

export interface WatchAsk {
  readonly taskId: string;
  readonly partner: string;
  readonly app: string;
  readonly tab: string | null;
  readonly hours: number;
  readonly max: number;
}

/** 앱 화면에 보일 하나 */
export interface WatchView {
  readonly id: string;
  readonly app: string;
  readonly partner: string;
  readonly state: string;
  readonly reason: string | null;
  readonly replies: number;
  readonly max: number;
  readonly until: string;
  /** 사람이 누르기를 기다리는 답과 그 앞의 상대 말 */
  readonly draft: { id: string; text: string; error: string | null; said: string[] } | null;
}

export interface WatchesParts {
  readonly desk: DeskClient;
  readonly reader: ChatReader;
  /** 이 컴퓨터의 빠른 모델이 있나 */
  readonly ready: () => boolean;
  readonly siteOf: (w: DeskWindowFull) => Promise<string | null>;
  /** 사람에게 지켜봐도 되는지 */
  readonly consent: (ask: WatchAsk, site: string | null) => Promise<boolean | 'timeout'>;
  readonly show: (views: readonly WatchView[]) => void;
}

type Send = (type: UpType, data: Readonly<Record<string, unknown>>) => string | null;

export class ReplyWatches {
  static readonly LIVE_MAX = 3;
  static readonly TICK_MS = 3_000;
  /** 깨움의 지금 모습을 서버에 다시 묻는 사이 */
  static readonly POLL_MS = 15_000;
  /** 상대를 찾으려고 열어 보는 창의 수 */
  private static readonly LOOK_MAX = 3;
  private readonly live = new Map<string, ReplyWatch>();
  /** 끝난 것 가운데 서버에 아직 알리지 못한 것 */
  private readonly owed = new Map<string, ReplyWatch>();
  /** 보낸 첫 알림의 봉투 id → 지켜보기 (서버의 거절) */
  private readonly first = new Map<string, string>();
  private readonly known = new Set<string>();
  private readonly asked = new Map<string, number>();
  private send: Send = () => null;
  private scripts: LocalScripts | null = null;
  private timer: NodeJS.Timeout | null = null;
  private asking = false;

  constructor(private readonly parts: WatchesParts) {}

  /** 로그인했다: 그 서버의 스크립트로 보낸다 */
  attach(scripts: LocalScripts): void {
    this.scripts = scripts;
  }

  /** hello에 싣는 것: 아직 살아 있는 지켜보기들. 여기 없는 것은 서버가 끝난 것으로 적는다 */
  get hello(): { watches: string[] } {
    return { watches: [...this.live.keys(), ...this.owed.keys()] };
  }

  get views(): WatchView[] {
    return [...this.live.values()].map((w) => ({
      id: w.plan.id,
      app: w.plan.app,
      partner: w.plan.partner,
      state: w.state,
      reason: w.reason,
      replies: w.replies,
      max: w.plan.max,
      until: new Date(w.plan.until).toISOString(),
      draft: w.draft && { ...w.draft, said: w.heard.map((l) => l.text) },
    }));
  }

  /** 지켜보기 하나를 연다. 그 상대의 창을 찾아 읽어 보고, 사람이 앱에서 허락해야 시작한다 */
  async open(ask: WatchAsk): Promise<ReplyWatch> {
    const same = [...this.live.values()].find(
      (w) =>
        w.plan.app.toLowerCase() === ask.app.toLowerCase() &&
        samePerson(w.plan.partner, ask.partner),
    );
    if (same) return same;
    if (!this.parts.ready())
      throw new LocalRefusal('no_model', '이 컴퓨터에서 화면을 읽을 모델이 꺼져 있어요');
    if (this.live.size >= ReplyWatches.LIVE_MAX)
      throw new LocalRefusal('too_many', `한 번에 ${ReplyWatches.LIVE_MAX}명까지 지켜봐요`);
    if (this.asking) throw new LocalRefusal('busy', '다른 지켜보기를 허락받는 중이에요');
    this.asking = true;
    try {
      return await this.begin(ask);
    } finally {
      this.asking = false;
    }
  }

  private async begin(ask: WatchAsk): Promise<ReplyWatch> {
    this.permit(ask.app);
    const { window, page } = await this.find(ask);
    if (page.group) throw new LocalRefusal('group', '단체 대화방은 지켜보지 않아요');
    const site = await this.parts.siteOf(window);
    const ok = await this.parts.consent(ask, site);
    if (ok !== true)
      throw ok === false
        ? new LocalRefusal('declined', '사람이 지켜보기를 허락하지 않았어요')
        : new LocalRefusal('unconfirmed', '그 컴퓨터에서 시간 안에 허락하지 않았어요');
    this.permit(ask.app);
    const watch = new ReplyWatch(
      {
        id: LocalScripts.uuidv7(),
        app: window.app,
        partner: page.with.slice(0, 80),
        window: window.window,
        site,
        max: ask.max,
        until: Date.now() + ask.hours * 3_600_000,
      },
      ask.taskId,
      page,
      {
        windows: () => this.windows(),
        thumb: (w) => this.thumb(w),
        site: this.parts.siteOf,
        read: (w, signal) => this.parts.reader.read(w, signal),
        allowed: () => this.allowed(window.app),
        send: (w, text) => this.deliver(w, text),
        changed: (w) => this.changed(w),
      },
    );
    this.live.set(watch.plan.id, watch);
    this.changed(watch);
    this.run();
    return watch;
  }

  /** 지켜보는 하나. id를 아는 일만 닿는다: 깨울 때마다 새 일이라 일 id로는 가르지 않는다 */
  get(id: string): ReplyWatch {
    const watch = this.live.get(id);
    if (!watch) throw new LocalRefusal('not_found', '지켜보기가 끝났거나 없어요');
    return watch;
  }

  /** 사람이 앱 화면에서 누른 것. text가 있으면 고쳐서 보낸다 */
  answer(draftId: string, send: boolean, text: string | null): void {
    const watch = [...this.live.values()].find((w) => w.draft?.id === draftId);
    if (!watch?.draft) return;
    if (!send) {
      watch.drop(draftId);
      return;
    }
    const said = (text ?? watch.draft.text).trim();
    // 다 지우고 누른 것은 보내라는 뜻이 아니다
    if (said) void watch.release(draftId, said);
  }

  stop(id: string, reason: 'person' | 'moda'): void {
    this.live.get(id)?.stop(reason);
  }

  stopAll(reason: 'halted' | 'app_closed'): void {
    for (const watch of [...this.live.values()]) watch.stop(reason);
  }

  /** 서버의 메시지. 지켜보기의 것이면 true */
  take(msg: Envelope, send: Send): boolean {
    this.send = send;
    const d = msg.data;
    if (msg.type === 'watch.turn') {
      const watch = this.live.get(d.watchId as string);
      const taskId = (d.taskId as string | null) ?? null;
      watch?.turned(d.n as number, d.state as 'busy', taskId);
      return true;
    }
    if (msg.type === 'watch.off') {
      this.stop(d.watchId as string, 'person');
      return true;
    }
    // 다시 붙었다: 지금 모습을 모두 다시 알린다 (welcome 처리가 끝난 뒤에)
    if (msg.type === 'welcome')
      queueMicrotask(() => {
        for (const w of [...this.live.values(), ...this.owed.values()]) this.report(w);
      });
    if (msg.type === 'error' && typeof d.re === 'string')
      this.live.get(this.first.get(d.re) ?? '')?.stop('refused');
    return false;
  }

  private permit(app: string): void {
    const state = this.allowed(app);
    if (state === 'paused') throw new LocalRefusal('paused', '이 컴퓨터가 멈춰 있어요');
    if (state !== 'ok') throw new LocalRefusal('no_grant', `${app}을 다룰 권한이 없어요`);
  }

  private allowed(app: string): 'ok' | 'paused' | 'no_grant' {
    const permits: Permits | null = this.scripts?.permitsNow ?? null;
    if (permits === null || permits.paused) return 'paused';
    if (DeskPolicy.blocked(app)) return 'no_grant';
    return permits.deny({ hands: ['desktop'] }, 'desktop', app, 'write') === null
      ? 'ok'
      : 'no_grant';
  }

  /** 그 상대와의 대화가 열린 창: 이름이 제목에 있는 창 → 앞 창 차례로 읽어 본다 */
  private async find(ask: WatchAsk) {
    const named = (w: DeskWindowFull) =>
      w.title.includes(ask.partner) || (ask.tab !== null && w.title.includes(ask.tab));
    const windows = (await this.windows())
      .filter((w) => w.app.toLowerCase() === ask.app.toLowerCase() && !w.minimized)
      .filter((w) => !DeskPolicy.blocked(w.app, w.bundle))
      .sort((a, b) => Number(named(b)) - Number(named(a)) || Number(b.front) - Number(a.front));
    const signal = AbortSignal.timeout(90_000);
    for (const window of windows.slice(0, ReplyWatches.LOOK_MAX)) {
      const page = await this.parts.reader.read(window, signal).catch(() => null);
      if (page && samePerson(page.with, ask.partner)) return { window, page };
    }
    throw new LocalRefusal(
      'not_open',
      `${ask.app}에 ${ask.partner}와의 대화가 열려 있지 않아요. pc_do로 그 대화를 먼저 여세요`,
    );
  }

  private async windows(): Promise<readonly DeskWindowFull[]> {
    const out = (await this.parts.desk.call('windows', {})) as { windows?: DeskWindowFull[] };
    return out.windows ?? [];
  }

  private async thumb(window: string): Promise<Uint8Array> {
    const out = (await this.parts.desk.call('thumb', { window })) as { gray?: unknown };
    return Buffer.from(String(out.gray ?? ''), 'base64');
  }

  private deliver(watch: ReplyWatch, text: string): Promise<SendResult> {
    if (!this.scripts) return Promise.resolve({ state: 'failed', why: '로그인이 풀렸어요' });
    return new WatchSend(this.scripts).send(watch.taskId, watch.plan, text);
  }

  private changed(watch: ReplyWatch): void {
    const { id } = watch.plan;
    if (watch.ended) {
      this.live.delete(id);
      this.owed.set(id, watch);
    }
    this.parts.show(this.views);
    this.report(watch);
  }

  /** 서버에 지금 모습을. 말은 싣지 않는다 */
  private report(watch: ReplyWatch): void {
    const { id, app, partner, max, until } = watch.plan;
    const sent = this.send('watch.state', {
      watchId: id,
      taskId: watch.taskId,
      app,
      partner,
      state: watch.state,
      reason: watch.reason,
      n: watch.n,
      replies: watch.replies,
      max,
      until: new Date(until).toISOString(),
    });
    if (sent === null) return;
    this.asked.set(id, Date.now());
    if (!this.known.has(id)) this.first.set(sent, id);
    this.known.add(id);
    if (watch.ended) this.owed.delete(id);
  }

  private run(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.beat(), ReplyWatches.TICK_MS);
    this.timer.unref?.();
  }

  private beat(): void {
    if (this.live.size === 0) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    for (const watch of this.live.values()) {
      void watch.tick();
      const waited = Date.now() - (this.asked.get(watch.plan.id) ?? 0);
      if (watch.phase === 'heard' && waited >= ReplyWatches.POLL_MS) this.report(watch);
    }
  }
}
