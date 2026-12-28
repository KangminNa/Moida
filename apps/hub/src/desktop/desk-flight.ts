import { HandError, type VerbContext } from '../hands';
import type { Eyes } from './desk-eyes';
import type { FlightNotes } from './desk-notes';
import { DeskOverview } from './desk-overview';
import { DeskSight, type Frame, type Photo } from './desk-sight';
import type { DeskWindow } from './desk-watch';
import { FlightActs, type FlightParts } from './flight-acts';
import { FlightPace } from './flight-pace';
import { BEHIND_LINE, FlightPlace } from './flight-place';
import type { FlightReport } from './flight-report';
import type { FlightRoutine } from './flight-routine';
import type { FlightRun } from './flight-run';
import type { PilotAct, PilotAnswer } from './pilot-answer';
import { actLabel, NO_ANSWER, readPilot, TIME_UP, UNREADABLE } from './pilot-answer';
import type { PilotReading } from './pilot-reading';
import type { PilotSteps } from './pilot-steps';
import { type PilotTask, pilotBrief } from './pilot-task';

// desktop.do의 일 하나 (V1, docs/허브.md 5m장): 화면의 흐름 → 모델 → 동작을 끝날 때까지. 규칙은 desk-pilot.ts의 머리

const TURNS_MAX = 40;
/** 생각하는 사이 이만큼(화면의 5%) 바뀌었으면 답이 낡은 것 */
const STALE_CELLS = 288;

/** 사람의 일 */
const PERSONS = new Set(['declined', 'os_permission', 'human_input']);

/** 차례 하나에 한 것과 모델에게 할 말 */
interface Performed {
  readonly text: string;
  readonly failed: string | null;
  readonly acts: readonly PilotAct[];
}
const UNREAD: Performed = { ...UNREADABLE, acts: [] };

/** 일 하나 */
export class DeskFlight {
  private readonly out: FlightReport;
  private readonly ctx: VerbContext;
  private readonly notes: FlightNotes;
  private readonly acts: FlightActs;
  /** 배운 순서 (D1c-2) */
  private readonly routine: FlightRoutine;
  private frame: Frame = 1;
  private readonly place: FlightPlace;
  /** 여기서 화면을 보고 답한 차례 (앞에서 글로 본 것은 뺀다) */
  private turns = 0;
  private readonly reading: PilotReading;
  private readonly steps: PilotSteps;
  private readonly task: PilotTask;

  constructor(
    private readonly p: FlightParts,
    private readonly eyes: Eyes,
    private readonly run: FlightRun,
    ctx: VerbContext,
  ) {
    this.out = run.out;
    this.steps = run.steps;
    this.notes = run.notes;
    this.reading = run.reading;
    this.task = run.task;
    this.routine = p.notes.routine(run.task.feature, run.task.goal);
    this.ctx = {
      ...ctx,
      ask: async (what) => {
        const ok = await this.out.timed('person', () => ctx.ask(what));
        // 확인 창이 앞을 가져갔다: 하던 창으로 돌아가 이어 한다
        if (ok) await this.acts.back();
        return ok;
      },
    };
    this.place = new FlightPlace(p, this.ctx);
    this.acts = new FlightActs(p, this.ctx, this.reading, this.place);
  }

  /** first는 일의 첫 창 (정하지 않았으면 지금 화면) */
  async fly(first: DeskWindow | null): Promise<Record<string, unknown>> {
    const { ctx, task } = this;
    if (first) this.acts.settleOn(first);
    let photo = await this.look();
    this.p.sight.passed();
    const { page } = this.run;
    if (page?.done) return this.report(photo.photo, true, null, page.model);
    let stuck = this.run.before;
    for (const model of this.eyes.models) {
      const talk = this.eyes.open(model);
      try {
        const learned = this.routine.begin(this.notes.here, stuck !== null);
        const around = [
          ...(await this.p.shelf.lines(task.app, ctx)),
          ...this.notes.begin(),
          ...(learned ? [learned] : []),
          ...((await this.place.on()) ? [BEHIND_LINE] : []),
        ];
        let text = pilotBrief(task, around, this.out.log, stuck, this.steps.lines(stuck !== null));
        let close: string | null = null;
        const pace = this.out.paced(new FlightPace(model === this.eyes.models.at(-1)));
        let again = false;
        stuck = null;
        while (stuck === null) {
          if (this.over()) return this.report(photo.photo, false, TIME_UP, model);
          const scenes = this.p.sight.passed();
          const { answer, gray } = await this.out.timed('think', () =>
            this.p.sight.during(
              talk.look(text, scenes, photo.photo.image, ctx.signal, close),
              this.frame,
              ctx,
            ),
          );
          ctx.signal.throwIfAborted();
          this.turns += 1;
          this.run.turns += 1;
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
          const did = plan ? await this.out.timed('act', () => this.perform(plan)) : UNREAD;
          const next = await this.look();
          const moved = DeskSight.cells(photo.gray, next.gray) > 0;
          this.routine.turned(moved, did.failed);
          if (moved) this.acts.moved();
          else if (did.acts.some((a) => a.kind === 'send')) this.reading.still();
          close = await this.closer();
          const seen = pace.step({
            acts: did.acts,
            failed: did.failed ? did.text : null,
            code: did.failed,
            change: FlightPace.change(moved, photo.photo.image === next.photo.image),
            closer: close !== null,
          });
          photo = next;
          const more = [this.notes.more(), this.routine.more(this.notes.here)].join('\n').trim();
          text = `${did.text}${seen} ${more}`.trim();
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
    return this.turns >= TURNS_MAX || this.run.late;
  }

  /** 크게 보자고 한 부분을 멈춘 화면에서 찍는다. 찍지 못해도 전체 사진으로 이어 간다 */
  private async closer(): Promise<string | null> {
    const { part } = this.acts;
    this.acts.part = null;
    if (!part) return null;
    try {
      const shot = await this.p.sight.closeUp(part, this.frame, this.ctx);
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
      const behind = await this.behind();
      if (behind) return behind;
      let windows = await this.p.overview.all(this.ctx);
      let front = windows.find((w) => w.front) ?? null;
      if (this.acts.home && (!front || DeskOverview.hidden(front, this.ctx))) {
        await this.acts.back();
        windows = await this.p.overview.all(this.ctx);
        front = windows.find((w) => w.front) ?? null;
      }
      if (front && !DeskOverview.hidden(front, this.ctx)) this.acts.settleOn(front);
      await this.notes.at(this.acts.home);
      this.frame = this.task.monitor ?? (await this.p.sight.monitorOf(front, this.ctx.signal));
      return this.still();
    });
  }

  /** 뒤에서 하는 중이면 그 창만 찍는다. 찍지 못하는 창이면 묻고 앞에서 (null) */
  private async behind(): Promise<Awaited<ReturnType<DeskFlight['still']>> | null> {
    const { home } = this.acts;
    if (!home || !(await this.place.on())) return null;
    try {
      const w = await this.place.window(home);
      this.acts.settleOn(w);
      await this.notes.at(w);
      this.frame = { window: w.window };
      return await this.still();
    } catch (error) {
      await this.place.seen(error, this.acts.home);
      await this.acts.back();
      return null;
    }
  }

  private async still(): Promise<{ photo: Photo; gray: Uint8Array }> {
    const gray = await this.p.sight.settled(this.frame, this.ctx);
    return { photo: await this.p.sight.shoot(this.frame, this.ctx), gray };
  }

  /** 명령들을 차례로. 못 한 것이 있으면 거기서 멈추고 까닭을 모델에게 알린다 */
  private async perform(plan: PilotAnswer): Promise<Performed> {
    const did: string[] = [];
    let failed: string | null = null;
    const acts = this.routine.next(plan);
    if (acts.length === 0)
      return { text: '할 일도 done도 없었습니다.', failed: 'unreadable', acts };
    for (const act of acts) {
      this.ctx.signal.throwIfAborted();
      try {
        const name = await this.acts.one(act);
        did.push(actLabel(act));
        this.routine.did(act, name, this.notes.here);
        // 이름으로 누를 때는 사진을 보지 않는다: 화면이 멈춘 뒤에 다음 이름을 찾는다
        if (act === acts.at(-1)) break;
        if (act.kind === 'press') await this.p.sight.settled(this.frame, this.ctx);
        else await this.p.sight.glance(this.frame, this.ctx);
      } catch (error) {
        // 거절 · 비밀 칸 · OS 권한 · 사람이 그 창을 쓰기 시작한 것은 스크립트가 끝난다. 나머지는 모델이 다시 본다
        const code = error instanceof HandError ? error.code : null;
        if (code === null || PERSONS.has(code)) throw error;
        if (code === 'secure' && act.kind === 'type') throw error;
        did.push(`${actLabel(act)} → 못 함: ${(error as Error).message}`);
        failed = code;
        this.routine.missedAct(act, this.notes.here);
        break;
      }
    }
    this.out.add(`${plan.say || '…'} (${did.join(' · ')})`);
    this.notes.did(plan.say, acts.slice(0, did.length), failed);
    return { text: `한 것: ${did.join(' · ')}.${this.routine.after(failed)}`, failed, acts };
  }

  private report(
    photo: Photo,
    done: boolean,
    stuck: string | null,
    model: string,
  ): Record<string, unknown> {
    // 모델이 답하지 못한 것은 사용법의 탓이 아니다
    if (stuck !== NO_ANSWER) {
      this.notes.end(done, this.run.turns, this.out.used());
      this.routine.end(done, this.reading.delivered);
    }
    return this.out.view(photo, {
      app: this.acts.home?.app ?? null,
      site: this.notes.site || null,
      reading: { ...this.reading.view(), ...this.steps.view(), ...this.routine.view() },
      ...(this.run.page ? { way: this.run.page.done ? 'page' : 'both' } : {}),
      done,
      stuck,
      turns: this.run.turns,
      model,
    });
  }
}
