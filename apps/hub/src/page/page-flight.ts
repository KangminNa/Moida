import type { FlightRun, PageEnd } from '../desktop/flight-run';
import { NO_ANSWER, TIME_UP, UNREADABLE } from '../desktop/pilot-answer';
import { pilotBrief } from '../desktop/pilot-task';
import { ACTS_MAX } from '../desktop/trail-mask';
import { HandError, type VerbContext } from '../hands';
import type { IconGuess, PageTalk } from './icon-guess';
import type { PageActs } from './page-acts';
import { type PageAct, type PageAnswer, readPage, trailOf } from './page-answer';
import { asChoose, blind } from './page-find';
import type { PageMap } from './page-map';
import { PagePlan, type PlanStep } from './page-plan';
import { PageProof } from './page-proof';
import { PageTrail } from './page-trail';
import type { PageView } from './page-view';

// 페이지를 글로 보며 하는 일 하나 (docs/허브.md 8n장): 페이지의 글 → 모델 → 동작 → 바뀐 줄을 끝날 때까지.
// 사진을 찍지 않아 한 차례가 짧고, 보이는 것을 한 번에 이어서 한다. 막히면 여기서 더 애쓰지 않고 화면을 보는 길로 넘긴다

const TURNS_MAX = 40;
/** 잇달아 이만큼 못 하거나 그대로면 막힌 것 */
const IDLE_MAX = 4;
/** 그대로인 페이지를 이만큼 기다리면 막힌 것 (ms) */
const WAIT_MAX = 25_000;
/** 페이지가 바뀌어도 같은 명령을 잇달아 이만큼 하면 막힌 것 */
const REPEAT_MAX = 12;
/** 누른 뒤 페이지가 멈추기를 기다리는 시간: 이어서 할 것이 있을 때 · 차례의 끝 (ms) */
const STEP_MS = 600;
const TURN_MS = 2000;
/** 화면으로 확인해야 하는 모습이 남았다 */
const SEE = '글로는 보이지 않는 모습(크기 · 색 · 자리)을 화면에서 확인해야 합니다';

interface Did {
  readonly text: string;
  readonly failed: boolean;
  readonly code: string | null;
  /** 못 한 명령. 다 했거나 답을 못 읽었으면 null */
  readonly missed: PageAct | null;
  /** 하나라도 했다 */
  readonly some: boolean;
}

const NOTHING = { failed: true, code: null, missed: null, some: false } as const;

export class PageFlight {
  private idle = 0;
  private waited = 0;
  private repeated = 0;
  private last = '';
  /** 앞 차례에 못 한 명령 */
  private missed = '';
  /** 그림으로 그린 화면에 쳤다: 됐는지 글로는 알 수 없다 */
  private drew = false;
  /** 앞에서 본 탭들. 그 뒤에 여기서 열린 탭으로 옮긴다 */
  private known: ReadonlySet<string> = new Set();
  /** 배운 순서와 정답지 (8n-2장) */
  private readonly learn: PageTrail;
  /** 저장 앞의 확인과 결과 글 (8n-7장) */
  private readonly proof: PageProof;

  constructor(
    private readonly view: PageView,
    private readonly acts: PageActs,
    private readonly talk: PageTalk,
    private readonly run: FlightRun,
    private readonly model: string,
    private readonly ctx: VerbContext,
    private readonly icons: IconGuess,
    wait: (ms: number) => Promise<unknown>,
    /** 이어서 할 동작을 이 컴퓨터의 앱 화면에 (page-plan.ts) */
    private readonly planned: (steps: readonly PlanStep[]) => void = () => {},
    /** 누르면 무엇이 나오는지 (page-map.ts) */
    private readonly map: PageMap | null = null,
  ) {
    this.learn = new PageTrail(run, view);
    this.proof = new PageProof(view, run.routine, run.said, wait, ctx.signal);
  }

  async fly(): Promise<PageEnd> {
    const { out, notes, reading, steps, task } = this.run;
    await out.timed('look', () => this.view.settled(TURN_MS, this.ctx.signal));
    // 범위 밖의 페이지를 모델에게 보내지 않는다
    await this.acts.site();
    this.known = await this.view.tab.others();
    this.proof.start();
    const begun = notes.begin();
    const learned = this.learn.lines();
    // 이 일의 차례를 이미 알면 지도까지 읽히지 않는다. 그 차례가 막히면 그때 준다
    const known = [...begun, learned ? '' : (this.map?.lines() ?? ''), learned].filter(Boolean);
    let text = pilotBrief(task, known, out.log, null, steps.lines(false));
    for (;;) {
      if (this.run.late) return this.end(TIME_UP);
      if (this.run.turns >= TURNS_MAX) return this.end('차례를 다 썼어요');
      const answer = await out.timed('think', () =>
        this.talk.ask(`${text}\n${this.view.show()}`, this.ctx.signal),
      );
      this.ctx.signal.throwIfAborted();
      this.run.turns += 1;
      if (answer === null) return this.end(NO_ANSWER);
      const raw = readPage(answer);
      const plan = raw && { ...raw, see: raw.see || this.drew };
      if (plan) {
        // 글을 그대로 받으므로 크게 보고 읽은 것과 같다
        if (plan.read) reading.closer();
        const said = { ...plan, acts: [], sent: null, play: null, done: plan.done && !plan.see };
        reading.add(said);
        steps.add(plan.acts.length === 0 ? said : { ...said, done: false });
        this.ctx.turn?.({ say: plan.say, steps: plan.acts.length });
        if (plan.name) this.learn.call(plan.name);
        // 이름 없는 것을 누르려 하면 사람에게 묻기 전에 그림부터 본다
        const named = plan.acts.some((a) => blind(this.view.page, a)) ? await this.named() : null;
        if (named) {
          text = named;
          continue;
        }
        if (plan.stuck) {
          const more = (await this.named()) ?? this.again(plan.stuck);
          if (more === null) return this.end(plan.stuck);
          text = more;
          continue;
        }
        if (plan.done && plan.acts.length === 0) {
          const unsure = this.proof.unsure();
          if (unsure?.stuck) return this.end(unsure.stuck);
          if (!unsure?.more) return plan.see ? this.end(SEE) : this.finished();
          text = unsure.more;
          continue;
        }
      }
      const before = this.view.lines;
      const did = plan
        ? await out.timed('act', () => this.perform(plan))
        : { text: UNREADABLE.text, ...NOTHING };
      await out.timed('look', () => this.settled(TURN_MS));
      await this.acts.site();
      this.map?.look();
      const same = !this.view.tab.dialog && before.join('\n') === this.view.lines.join('\n');
      if (plan) this.learn.turned(!same, did.code);
      await this.proof.after();
      if (plan?.last && !did.failed && (await this.sure(plan))) return this.finished();
      const stuck = this.pace(plan?.acts ?? [], did, same);
      if (stuck) {
        const more = (await this.named()) ?? this.again(null);
        if (more === null) return this.end(stuck);
        text = more;
        continue;
      }
      const map = did.failed ? this.map?.lines() : '';
      const got = this.proof.reply();
      text = [did.text + this.acts.picked(), got, notes.more(), map, this.learn.lines()]
        .filter(Boolean)
        .join('\n');
    }
  }

  /** 명령들을 차례로. 못 한 것이 있으면 거기서 멈추고 까닭을 모델에게 알린다 */
  private async perform(plan: PageAnswer): Promise<Did> {
    const acts = [...plan.acts];
    if (acts.length === 0) return { text: '할 일도 done도 없었습니다.', ...NOTHING };
    const did: string[] = [];
    const names: string[] = [];
    let failed: string | null = null;
    let missed: PageAct | null = null;
    const { reach } = this.acts;
    reach.begin();
    const shown = new PagePlan(this.view, plan.acts, this.planned);
    for (let i = 0; i < acts.length; i++) {
      this.ctx.signal.throwIfAborted();
      const pick = asChoose(this.view.page, acts[i], acts[i + 1]);
      if (pick) {
        acts.splice(i, 2, pick);
        shown.done();
      }
      const due = await this.proof.due(acts[i]);
      const gap = due ?? (i > 0 ? this.learn.gap(acts[i], names.at(-1)) : null);
      if (gap) acts.splice(i, 0, gap);
      const act = acts[i];
      if (!act) break;
      let held: string | null = null;
      try {
        // 아직 보지 못한 확인 창에는 답하지 않는다: 글을 본 뒤에 답한다
        if (i > 0 && act.kind === 'dialog')
          throw new HandError('stale_target', '확인 창의 글을 보고 답합니다');
        const before = PageFlight.presses(act) ? reach.look() : null;
        const was = act.kind === 'press' ? this.map?.before() : undefined;
        held = i > 0 ? this.proof.halt() : null;
        if (act.kind === 'press') held ??= await this.proof.before(this.called(act.at));
        if (held) throw new HandError('stale_target', held);
        const { text, name, sent } = await this.acts.one(act);
        this.proof.did(act, name, this.acts.item);
        reach.did(before);
        this.map?.did(act, name, sent, was);
        if (!gap) shown.done();
        this.learn.did(act, name, sent);
        this.drew ||= act.kind === 'type';
        did.push(text);
        names.push(name);
        if (i < acts.length - 1 && PageFlight.changes(act)) {
          await this.settled(STEP_MS);
          await this.proof.after();
        }
      } catch (error) {
        // 거절 · 비밀 칸은 사람의 일이라 스크립트가 끝난다. 나머지는 모델이 다시 본다
        if (!(error instanceof HandError)) throw error;
        if (error.code === 'declined' || error.code === 'secure') throw error;
        failed = error.code;
        missed = act;
        shown.fail();
        // 앞의 것을 하고 나서 못 한 것은 막힌 길이 아니라 아직 안 뜬 것일 때가 많다: 막힌 곳으로 남기지 않는다
        if (i === 0 && !held) this.learn.failed(act);
        this.run.routine.proof.failed(error.code, 'at' in act && act.at);
        let hint = '';
        if (
          error.code === 'not_found' &&
          act.kind === 'press' &&
          typeof act.at === 'string' &&
          !act.row
        ) {
          this.map?.missed(act.at);
          hint = this.proof.lost(act.at);
        }
        names.push('');
        did.push(
          `못 함: ${error.message}. ${i > 0 ? '앞의 것은 이미 했으니 되풀이하지 않습니다. ' : ''}뒤의 명령은 하지 않았습니다${hint}`,
        );
        break;
      }
    }
    this.run.out.add(`${plan.say || '…'} (${did.map(PageFlight.line).join(' · ')})`);
    this.trail(plan.say, acts.slice(0, did.length), names, failed);
    const some = missed !== acts[0];
    return {
      text: `한 것: ${did.join(' · ')}`,
      failed: failed !== null,
      code: failed,
      missed,
      some,
    };
  }

  /** 해 본 일이 전과 똑같이 끝났다: 모델에게 한 번 더 묻지 않는다 */
  private async sure(plan: PageAnswer): Promise<boolean> {
    const { out, task } = this.run;
    if (plan.see || plan.read || plan.stuck || task.steps.length > 0) return false;
    const text = await out.timed('look', () => this.proof.result());
    if (text) {
      this.ctx.turn?.({ say: `결과 글 확인함: ${text}`, steps: 0 });
      out.add(`결과 글 확인함: ${text}`);
    } else if (this.proof.why) out.add(`끝난 화면을 AI가 확인함 (${this.proof.why})`);
    return text !== null;
  }

  private finished(): PageEnd {
    this.acts.icons.kept();
    this.proof.kept();
    return this.end(null);
  }

  private called(at: number | string): string {
    if (typeof at === 'string') return at;
    const item = this.view.page?.items.get(at);
    return item?.taught || item?.name || item?.text || '';
  }

  /** 이름 없는 아이콘의 이름을 짐작한다. 새로 알게 된 것이 없으면 null */
  private async named(): Promise<string | null> {
    const { out } = this.run;
    if (!(await out.timed('think', () => this.icons.look(this.ctx.signal)))) return null;
    await this.view.read();
    this.rested();
    out.add('이름 없는 아이콘을 보고 이름을 짐작함');
    return '아직 아무것도 누르지 않았습니다. 이름 없는 아이콘을 사진으로 보고 이름을 붙였습니다("(짐작)"). 할 일에 맞는 것부터 눌러 봅니다.';
  }

  private again(why: string | null): string | null {
    const more = this.learn.hint(why);
    if (more) this.rested();
    return more;
  }

  private rested(): void {
    this.idle = 0;
    this.waited = 0;
    this.repeated = 0;
  }

  /** 멈춘 페이지. 여기서 눌러 새 탭이 열렸으면 그 탭으로 옮긴다 */
  private async settled(ms: number): Promise<void> {
    await this.view.settled(ms, this.ctx.signal);
    if (await this.proof.answered()) await this.view.settled(ms, this.ctx.signal);
    if (this.view.tab.dialog) return;
    const tab = await this.view.tab.opened(this.known);
    if (!tab) return;
    await this.view.move(tab);
    this.known = await tab.others();
    await this.view.settled(ms, this.ctx.signal);
  }

  /** 나아가고 있는가. 막혔으면 까닭 */
  private pace(acts: readonly PageAct[], did: Did, same: boolean): string | null {
    const now = JSON.stringify(acts);
    this.repeated = now === this.last ? this.repeated + 1 : 1;
    this.last = now;
    const waits = acts.length > 0 && acts.every((a) => a.kind === 'wait');
    // 찾기만 했거나, 그림에 쳐서 글이 그대로인 것은 헛디딘 것이 아니다
    const looks =
      acts.some((a) => a.kind === 'type') ||
      (acts.length > 0 && acts.every((a) => a.kind === 'find' || a.kind === 'scroll'));
    this.waited =
      waits && same
        ? this.waited +
          acts.reduce((sum, a) => sum + (a.kind === 'wait' ? Math.max(a.ms, 500) : 0), 0)
        : 0;
    // 여럿을 하다가 뒤에서 멈춘 것은 나아간 것이다. 같은 데서 또 멈추면 막힌 것이다
    const missed = did.missed ? JSON.stringify(did.missed) : '';
    const again = missed !== '' && missed === this.missed;
    this.missed = missed;
    const slipped = did.failed ? same || !did.some || again : same && !waits && !looks;
    this.idle = slipped ? this.idle + 1 : 0;
    if (slipped) this.run.notes.slip();
    if (this.idle >= IDLE_MAX) return did.failed ? did.text : '눌러도 페이지가 나아가지 않아요';
    if (this.waited >= WAIT_MAX) return '기다려도 페이지가 바뀌지 않아요';
    return this.repeated >= REPEAT_MAX ? '같은 동작을 되풀이해도 끝나지 않아요' : null;
  }

  private trail(
    say: string,
    acts: readonly PageAct[],
    names: readonly string[],
    failed: string | null,
  ): void {
    const trail = acts.flatMap((a, i) => trailOf(a, names[i] ?? '') ?? []);
    if (trail.length > 0) this.run.notes.did(say, trail.slice(0, ACTS_MAX * 5), failed);
  }

  private end(stuck: string | null): PageEnd {
    return { done: stuck === null, stuck, model: this.model };
  }

  /** 뒤의 명령이 바뀐 페이지를 보아야 하는 것. 칸은 잇달아 채운다 */
  private static changes(act: PageAct): boolean {
    return !['fill', 'find', 'wait'].includes(act.kind);
  }

  /** 새 화면을 띄울 수 있는 것: 그 뒤에 이름으로 적은 것은 새 화면에서 찾는다 */
  private static presses(act: PageAct): boolean {
    if (act.kind === 'key') return act.key === 'Enter' || act.key === 'Escape';
    return ['press', 'double', 'right', 'drag', 'dialog'].includes(act.kind);
  }

  /** 기록 한 마디: 찾은 줄은 싣지 않는다 */
  private static line(did: string): string {
    return did.split('\n')[0]?.slice(0, 120) ?? '';
  }
}
