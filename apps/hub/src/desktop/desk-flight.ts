import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import type { Eyes } from './desk-eyes';
import type { DeskNotes, FlightNotes } from './desk-notes';
import { DeskOverview } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import type { DeskShelf } from './desk-shelf';
import { DeskSight, type Photo } from './desk-sight';
import { DeskTouch } from './desk-touch';
import type { DeskWindow } from './desk-watch';
import { FlightPace } from './flight-pace';
import { FlightReport } from './flight-report';
import type { Box, PilotAct, PilotAnswer } from './pilot-answer';
import { actLabel, NO_ANSWER, readPilot, UNREADABLE } from './pilot-answer';
import { PilotReading } from './pilot-reading';
import { PilotSteps } from './pilot-steps';
import { type PilotTask, pilotBrief } from './pilot-task';

// desktop.do의 일 하나 (V1, docs/허브.md 5m장): 화면의 흐름 → 모델 → 동작을 끝날 때까지. 규칙은 desk-pilot.ts의 머리

const TURNS_MAX = 40;
const LOG_MAX = 40;
/** 생각하는 사이 이만큼(화면의 5%) 바뀌었으면 답이 낡은 것 */
const STALE_CELLS = 288;
/** 확인 창이 닫히고 하던 창이 돌아올 때까지 (ms) */
const BACK_MS = 200;

export interface FlightParts {
  readonly desk: DeskClient;
  readonly sight: DeskSight;
  readonly touch: DeskTouch;
  readonly overview: DeskOverview;
  readonly shelf: DeskShelf;
  readonly notes: DeskNotes;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly attach: (w: DeskWindow) => void;
  readonly now: () => number;
}

/** 일 하나 */
export class DeskFlight {
  private readonly out: FlightReport;
  private readonly ctx: VerbContext;
  private readonly notes: FlightNotes;
  /** 하던 창: 글 · 키는 여기로 간다. 사람이 다른 창을 앞으로 가져와도 돌아온다 */
  private home: DeskWindow | null = null;
  private monitor = 1;
  /** 마지막으로 친 글 (확인 창에 보일 진짜 글, 검색 Enter인지) */
  private typed = '';
  /** 사람이 허락한 보내기. 보낸 뒤 화면이 바뀌면 지운다 */
  private readonly approved = new Set<string>();
  private turns = 0;
  private readonly reading = new PilotReading();
  private readonly steps: PilotSteps;
  /** 모델이 크게 보자고 한 부분. 다음 차례에 함께 보낸다 (V5a) */
  private part: Box | null = null;

  constructor(
    private readonly p: FlightParts,
    private readonly eyes: Eyes,
    private readonly task: PilotTask,
    ctx: VerbContext,
  ) {
    this.out = new FlightReport(p.now);
    this.steps = new PilotSteps(task.steps);
    this.notes = p.notes.open(ctx, task.feature);
    this.ctx = {
      ...ctx,
      ask: async (what) => {
        const ok = await this.out.timed('person', () => ctx.ask(what));
        // 확인 창이 앞을 가져갔다: 하던 창으로 돌아가 이어 한다
        if (ok) await this.back();
        return ok;
      },
    };
  }

  async fly(): Promise<Record<string, unknown>> {
    const { ctx, task } = this;
    const first = await this.p.shelf.start(task, ctx);
    if (first) this.settleOn(first);
    let photo = await this.look();
    this.p.sight.passed();
    let stuck: string | null = null;
    for (const model of this.eyes.models) {
      const talk = this.eyes.open(model);
      try {
        const around = [...(await this.p.shelf.lines(task.app, ctx)), ...this.notes.begin()];
        let text = pilotBrief(task, around, this.out.log, stuck, this.steps.lines(stuck !== null));
        let close: string | null = null;
        const pace = new FlightPace(model === this.eyes.models.at(-1));
        let again = false;
        stuck = null;
        while (stuck === null) {
          if (this.over()) return this.report(photo.photo, false, '시간이 다 됐어요', model);
          const scenes = this.p.sight.passed();
          const { answer, gray } = await this.out.timed('think', () =>
            this.p.sight.during(
              talk.look(text, scenes, photo.photo.image, ctx.signal, close),
              this.monitor,
              ctx,
            ),
          );
          ctx.signal.throwIfAborted();
          this.turns += 1;
          // 늘 움직이는 화면(영상)에서 맴돌지 않게 잇달아 버리지는 않는다
          again = !again && gray !== null && DeskSight.cells(photo.gray, gray) >= STALE_CELLS;
          if (again && answer !== null) {
            photo = await this.look();
            text =
              '생각하는 사이 화면이 바뀌어 앞의 명령은 하지 않았습니다. 지금 화면으로 다시 정하세요.';
            continue;
          }
          const plan = answer === null ? null : readPilot(answer);
          this.reading.add(plan);
          this.steps.add(plan);
          if (answer === null) stuck = NO_ANSWER;
          else if (plan?.stuck) stuck = plan.stuck;
          if (stuck !== null) break;
          ctx.turn?.({ say: plan?.say ?? '', steps: plan?.acts.length ?? 0 });
          if (plan?.done && plan.acts.length === 0) {
            const owed = this.reading.owes();
            if (owed === null) return this.report(photo.photo, true, null, model);
            photo = await this.look();
            close = null;
            text = owed;
            continue;
          }
          const did = plan ? await this.out.timed('act', () => this.perform(plan)) : UNREADABLE;
          const next = await this.look();
          const moved = DeskSight.cells(photo.gray, next.gray) > 0;
          if (moved) this.approved.clear();
          else if (plan?.acts.some((a) => a.kind === 'send')) this.reading.still();
          close = await this.closer();
          const seen = pace.step({
            acts: plan?.acts ?? [],
            failed: did.failed ? did.text : null,
            change: FlightPace.change(moved, photo.photo.image === next.photo.image),
            closer: close !== null,
          });
          photo = next;
          text = `${did.text}${seen} ${this.notes.more()}`.trim();
          if (pace.slipped) this.notes.slip();
          stuck = pace.stuck;
        }
        if (stuck !== NO_ANSWER) this.notes.slip(true);
      } finally {
        talk.close();
      }
    }
    return this.report(photo.photo, false, stuck ?? '막혔어요', this.eyes.models.at(-1) ?? '');
  }

  private over(): boolean {
    return this.turns >= TURNS_MAX || this.out.used() > this.task.seconds * 1000;
  }

  /** 크게 보자고 한 부분을 멈춘 화면에서 찍는다. 찍지 못해도 전체 사진으로 이어 간다 */
  private async closer(): Promise<string | null> {
    const { part } = this;
    this.part = null;
    if (!part) return null;
    try {
      const shot = await this.p.sight.closeUp(part, this.monitor, this.ctx);
      this.reading.closer();
      return shot;
    } catch (error) {
      if (error instanceof HandError && error.code === 'not_found') return null;
      throw error;
    }
  }

  /** 멈춘 화면을 찍는다. 앞 창이 다룰 수 없는 창(사람이 연 것 · 확인 창)이면 하던 창으로 돌아간다 */
  private look(): Promise<{ photo: Photo; gray: Uint8Array }> {
    return this.out.timed('look', async () => {
      let windows = await this.p.overview.all(this.ctx);
      let front = windows.find((w) => w.front) ?? null;
      if (this.home && (!front || DeskOverview.hidden(front, this.ctx))) {
        await this.back();
        windows = await this.p.overview.all(this.ctx);
        front = windows.find((w) => w.front) ?? null;
      }
      if (front && !DeskOverview.hidden(front, this.ctx)) this.settleOn(front);
      await this.notes.at(this.home);
      this.monitor = this.task.monitor ?? (await this.p.sight.monitorOf(front, this.ctx.signal));
      const gray = await this.p.sight.settled(this.monitor, this.ctx);
      return { photo: await this.p.sight.shoot(this.monitor, this.ctx), gray };
    });
  }

  private settleOn(w: DeskWindow): void {
    this.home = w;
    this.p.attach(w);
  }

  /** 하던 창을 다시 앞으로 */
  private async back(): Promise<void> {
    if (!this.home) return;
    await this.p.desk
      .call('focus', { window: this.home.window }, this.ctx.signal)
      .catch(() => null);
    await this.p.wait(BACK_MS);
  }

  /** 명령들을 차례로. 못 한 것이 있으면 거기서 멈추고 까닭을 모델에게 알린다 */
  private async perform(plan: PilotAnswer): Promise<{ text: string; failed: boolean }> {
    const did: string[] = [];
    let failed: string | null = null;
    if (plan.acts.length === 0) return { text: '할 일도 done도 없었습니다.', failed: true };
    for (const act of plan.acts) {
      this.ctx.signal.throwIfAborted();
      try {
        await this.one(act);
        did.push(actLabel(act));
        if (act !== plan.acts.at(-1)) await this.p.sight.glance(this.monitor, this.ctx);
      } catch (error) {
        // 거절 · 비밀 칸 · OS 권한은 사람의 일이라 스크립트가 끝난다. 나머지는 모델이 다시 본다
        const code = error instanceof HandError ? error.code : null;
        if (code === null || code === 'declined' || code === 'os_permission') throw error;
        if (code === 'secure' && act.kind === 'type') throw error;
        did.push(`${actLabel(act)} → 못 함: ${(error as Error).message}`);
        failed = code;
        break;
      }
    }
    if (this.out.log.length < LOG_MAX) this.out.log.push(`${plan.say || '…'} (${did.join(' · ')})`);
    this.notes.did(plan.say, plan.acts.slice(0, did.length), failed);
    return { text: `한 것: ${did.join(' · ')}.`, failed: failed !== null };
  }

  private async one(act: PilotAct): Promise<void> {
    const { ctx, p } = this;
    switch (act.kind) {
      case 'click':
      case 'double':
      case 'scroll':
        if (act.kind !== 'scroll') this.typed = '';
        await p.touch.at(act, act.kind, ctx);
        return;
      case 'wait':
        await p.wait(act.ms);
        return;
      case 'zoom':
        this.part = p.sight.part(act.box);
        return;
      case 'tab':
      case 'open':
        this.typed = '';
        return this.settleOn(await p.shelf.to(act, ctx));
      case 'type': {
        const w = await this.front();
        await p.touch.site(w, ctx);
        // 줄바꿈의 Enter는 보내기가 될 수 있다: 메신저 · 편집기가 함께 쓰는 Shift+Enter로 줄만 바꾼다
        for (const [i, line] of act.text.replace(/\r\n/g, '\n').split('\n').entries()) {
          if (i > 0) await p.desk.call('keys', { keys: 'shift+enter' }, ctx.signal);
          if (line) await p.desk.call('text', { text: line }, ctx.signal);
        }
        this.typed += act.text;
        return;
      }
      case 'key':
        return this.key(act.key, act.why);
      case 'send': {
        // 확인 창에는 모델의 말이 아니라 방금 친 진짜 글을 보인다
        const text = this.typed || act.text;
        const key = `${act.to}\n${text}`;
        if (!this.approved.has(key)) {
          if (
            !ctx.sends?.(act.to, text) &&
            !(await ctx.ask(`${act.to || '지금 창'}에 보내기: ${text}`))
          )
            throw new HandError('declined', '보내기를 거절했어요');
          this.approved.add(key);
        }
        if (act.at) await p.touch.at(act.at, 'click', ctx, true);
        else await this.press('enter');
        this.reading.sent(act.to, text);
        this.typed = '';
      }
    }
  }

  private async key(raw: string, why: string): Promise<void> {
    const key = DeskPolicy.key(raw);
    if (!key) throw new HandError('not_found', `모르는 키예요: ${raw}`);
    const w = await this.front();
    const search = key === 'enter' && DeskTouch.searching(why, this.typed, w.app);
    // 글을 치던 중이 아닌 Delete는 고른 파일 · 메일을 지운다 (무엇을 골랐는지 접근성으로 알 수 없다)
    const wipes = /^(delete|del)$/.test(key) && !this.typed;
    if (wipes || (DeskPolicy.riskyKey(key) && !search)) {
      const what = key === 'enter' && this.typed ? `Enter 누르기: ${this.typed}` : `${key} 키`;
      if (!(await this.ctx.ask(`${what} (보내기 · 지우기일 수 있어요)`)))
        throw new HandError('declined', `${key}를 거절했어요`);
    }
    await this.press(key);
    if (key === 'enter') this.typed = '';
  }

  private async press(key: string): Promise<void> {
    await this.p.touch.site(await this.front(), this.ctx);
    await this.p.desk.call('keys', { keys: key }, this.ctx.signal);
  }

  /** 글 · 키가 갈 창. 사람이 다른 앱을 앞으로 가져왔으면 하던 창으로 돌아온다 */
  private async front(): Promise<DeskWindow> {
    const read = async () =>
      (await this.p.desk.call('front', {}, this.ctx.signal)) as DeskWindow | null;
    let w = await read();
    if (this.home && w?.app !== this.home.app) {
      await this.back();
      w = await read();
    }
    if (!w) throw new HandError('not_found', '앞에 있는 창이 없어요');
    if (DeskPolicy.blocked(w.app, w.bundle) || !this.ctx.allows(w.app, 'write'))
      throw new HandError('out_of_scope', `${w.app}은 다룰 수 없는 창이에요`);
    return w;
  }

  private report(
    photo: Photo,
    done: boolean,
    stuck: string | null,
    model: string,
  ): Record<string, unknown> {
    // 모델이 답하지 못한 것은 사용법의 탓이 아니다
    if (stuck !== NO_ANSWER) this.notes.end(done, this.turns, this.out.used());
    return this.out.view(photo, {
      app: this.home?.app ?? null,
      site: this.notes.site || null,
      reading: { ...this.reading.view(), ...this.steps.view() },
      done,
      stuck,
      turns: this.turns,
      model,
    });
  }
}
