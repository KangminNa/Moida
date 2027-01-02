import type { FlightRoutine } from '../desktop/flight-routine';
import { PageTab } from '../page/page-tab';
import type { PageWire } from '../page/page-wire';
import { type Proof, type Routine, RoutineBook, type RoutineStep } from '../routine-book';
import type { Eyed } from '../routine-fixes';
import type { TeachNeeds } from './hub-teach';
import { another, changedIn, fieldOf, type Heard, joinSteps, nameOf, nearest } from './teach-join';
import { fixedSay, valueSay } from './teach-say';
import { seenLine } from './teach-view';
import { type Taught, TeachWatch } from './teach-watch';

// 사람이 고친 것으로 정답지가 나아진다 (docs/허브.md 8r-3장). Moda가 그 탭에서 멈추거나 끝낸 뒤 몇 분만 같은 탭을 듣는다.
// 막힌 뒤에 사람이 끝내면 빠진 동작을 정답지에 끼우고, 끝낸 뒤에 값을 고치면 두 번째에 "할 때마다 정함"으로 바꾼다.
// 끝난 것이 화면에서 확인되지 않으면 아무것도 배우지 않는다. Moda가 다시 움직이면 바로 그만 듣는다

/** Moda의 일 하나가 끝난 모습 */
export interface Ended {
  readonly tab: string;
  readonly trail: ReturnType<FlightRoutine['trail']>;
  readonly done: boolean;
  readonly stuck: string;
  readonly chatId: string | null;
}

export interface AfterView {
  /** 듣는 중. stuck이면 막혀서 이어 하기를 기다리고, 아니면 끝낸 뒤 고치는 것을 잠깐 본다 */
  readonly now: {
    readonly name: string;
    /** 막힌 까닭. 끝냈으면 null */
    readonly stuck: string | null;
    readonly lines: readonly string[];
  } | null;
  /** 방금 배운 것 */
  readonly learned: { readonly id: string; readonly say: string } | null;
  /** 끝난 것을 확인하지 못했거나 새로운 것이 없었다 */
  readonly note: string | null;
}

interface Now {
  readonly run: Ended;
  readonly routine: Routine;
  watch: TeachWatch | null;
  over: 'done' | 'quit' | null;
  /** 마지막으로 무엇을 한 때 */
  since: number;
  count: number;
}

const LOOK_MS = 300;
/** 아무것도 안 하면 그만 듣는 시간: 막힌 뒤 · 끝낸 뒤. 가장 길게 (ms) */
const STUCK_MS = 5 * 60_000;
const DONE_MS = 2 * 60_000;
const LONG_MS = 10 * 60_000;
/** 결과 글이 나온 뒤 이만큼 더 하지 않으면 끝낸 것이다: 정답지와 같은 끝 · 다른 끝 */
const SURE_MS = 1500;
const WEAK_MS = 15_000;
/** 앞의 일에 이어 본다 */
const SAME_MS = 10 * 60_000;
/** 배웠다는 말을 O.D에 보이는 시간 */
const TOLD_MS = 60_000;

const NOTE = {
  unsure: '끝난 것을 화면에서 확인하지 못해서 배우지 않았어요',
  none: '새로 배울 것은 없었어요',
};

export class TeachAfter {
  changed: (view: AfterView) => void = () => {};
  private routines: RoutineBook | null = null;
  private now: Now | null = null;
  private last: { readonly run: Ended; readonly routine: Routine; readonly at: number } | null =
    null;
  private learned: AfterView['learned'] = null;
  private note: string | null = null;
  private told: AfterView['learned'] | string = null;

  constructor(
    private readonly needs: Omit<TeachNeeds, 'front' | 'wire'> & {
      /** 지금 이어진 연결. 새로 붙지는 않는다 */
      readonly wire: () => PageWire | null;
    },
  ) {}

  use(routines: RoutineBook): void {
    this.begin();
    this.routines = routines;
    this.last = null;
  }

  /** Moda가 화면을 쓰기 시작한다. Moda가 누르는 것을 사람의 것으로 듣지 않는다 */
  begin(): void {
    this.close();
  }

  /** Moda의 일이 끝났다 */
  end(run: Ended): void {
    const { last } = this;
    // 막힌 뒤 Moda가 다른 길로 더 해 봤다: 처음의 일로 이어 본다
    const again =
      last && !last.run.done && last.run.tab === run.tab && last.run.chatId === run.chatId;
    const fresh = again && this.needs.now() - last.at < SAME_MS;
    const mine = run.trail.shown ?? nearest(run.trail.known, run.trail.steps);
    const routine = mine ?? (fresh ? last.routine : null);
    if (!routine || !this.routines || routine.steps.length === 0) return;
    const steps = !mine && fresh ? [...last.run.trail.steps, ...run.trail.steps] : run.trail.steps;
    const full = { ...run, trail: { ...run.trail, steps } };
    this.last = { run: full, routine, at: this.needs.now() };
    const now: Now = {
      ...{ run: full, routine, watch: null, over: null },
      ...{ since: this.needs.now(), count: 0 },
    };
    this.now = now;
    this.show();
    void this.follow(now)
      .catch((error: Error) => {
        console.warn(`허브: 이어서 하신 것을 보지 못했어요 (${error.message})`);
      })
      .finally(() => {
        void now.watch?.close().catch(() => null);
        if (this.now !== now) return;
        this.now = null;
        this.show();
      });
  }

  /** 확인 창에서 거절했다. 까닭을 듣기 전에는 고치지 않고 적어만 둔다 */
  refused(trail: Ended['trail']): void {
    const r = trail.shown;
    if (!r || !this.routines) return;
    const at = new Date(this.needs.now()).toISOString();
    const eyed = TeachAfter.eye(r.eyed ?? [], [{ kind: 'refused', on: '' }], at, new Set());
    this.routines.keep(this.routines.find(r, r.feature) ?? r, { eyed });
  }

  /** 다 했어요 */
  done(): void {
    if (this.now) this.now.over ??= 'done';
  }

  /** 알겠어요 */
  ok(): void {
    this.learned = null;
    this.note = null;
    this.show();
  }

  quit(): void {
    if (this.now) this.now.over = 'quit';
    this.now = null;
  }

  /** 그만두기 */
  close(): void {
    this.quit();
    this.ok();
  }

  private async follow(now: Now): Promise<void> {
    const wire = this.needs.wire();
    if (!wire) return;
    const tab = await PageTab.open(wire, now.run.tab);
    const url = await tab.url();
    const { labels, wait } = this.needs;
    const may = (at: string) => this.may(at);
    if (now.over || !may(url)) return await tab.close();
    const tools = { labels, eyes: null, may, wait, now: this.needs.now };
    const watch = await TeachWatch.on(wire, tab, url, tools);
    now.watch = watch;
    watch.changed = () => this.show();
    this.show();
    const began = this.needs.now();
    for (;;) {
      if (now.over === 'quit') return;
      if (!this.needs.alive() || watch.left || watch.gone) return;
      const sure = this.ended(now, watch);
      if (now.over === 'done' || sure) break;
      const idle = this.needs.now() - now.since;
      if (idle > (now.run.done ? DONE_MS : STUCK_MS) || this.needs.now() - began > LONG_MS) return;
      this.needs.used();
      await wait(LOOK_MS);
    }
    const taught = await watch.end();
    // 끝내는 사이 Moda가 다시 시작했다
    if (this.now === now) this.keep(now, taught, (text) => watch.wrote(text));
  }

  /** 사람이 끝냈는가. 결과 글이 나오고 잠깐 더 하지 않았을 때 */
  private ended(now: Now, watch: TeachWatch): boolean {
    const count = watch.seen.length;
    const at = this.needs.now();
    if (count !== now.count) Object.assign(now, { count, since: at });
    const { last } = watch;
    if (!last?.proof) return false;
    // Moda가 마지막 누르기까지 했으면 남은 것은 뜬 창에 답하는 것뿐이다
    const strong = this.whole(now) || TeachAfter.same(now.routine, last.step, last.proof);
    return at - now.since > (strong ? SURE_MS : WEAK_MS);
  }

  /** Moda가 정답지의 끝까지 눌렀다 */
  private whole({ run, routine }: Now): boolean {
    const end = routine.steps.at(-1);
    return !!end && !run.done && run.trail.steps.some((s) => nameOf(s) === nameOf(end));
  }

  /** 정답지와 같은 것을 누르고 끝났거나 같은 결과 글이 나왔다 */
  private static same(r: Routine, step: RoutineStep, proof: Proof | null): boolean {
    const end = r.steps.at(-1);
    const press = !!end && nameOf(end) === nameOf(step) && fieldOf(step) === null;
    return press || !!proof?.lines.some((l) => r.proof?.lines.includes(l));
  }

  private keep(now: Now, taught: Taught, wrote: (text: string) => boolean): void {
    const { routines } = this;
    const r = routines?.find(now.routine, now.routine.feature);
    if (!routines || !r || taught.site !== r.site) return;
    // 결과 글이 나온 뒤에 한 것은 다른 일이다
    const cut = taught.ties.findIndex((t, i) => {
      const was = taught.steps[i - 1];
      return !!t.over && !!was && TeachAfter.same(r, was, t.over);
    });
    const steps = cut < 0 ? taught.steps : taught.steps.slice(0, cut);
    const proof = cut < 0 ? taught.proof : (taught.ties[cut]?.over ?? null);
    const end = steps.at(-1);
    // 결과 글이 없는 사이트는 사람이 다 했다고 하고 정답지의 끝까지 눌렀을 때만
    const asked = now.over === 'done' && !!end && fieldOf(end) === null;
    if (!end || !(proof || (asked && (this.whole(now) || TeachAfter.same(r, end, null))))) {
      if (now.over === 'done') this.note = NOTE.unsure;
      return;
    }
    const { trail, done, stuck } = now.run;
    const seen = new Set((r.eyed ?? []).filter((e) => e.kind === 'field').map((e) => e.on));
    const heard: Heard[] = steps.map((step, i) => {
      const tie = taught.ties[i];
      return {
        step,
        must: tie?.must ?? false,
        from: tie?.from ?? null,
        fields: tie?.fields ?? new Set(),
      };
    });
    const values = changedIn(r.steps, trail.steps, steps, wrote);
    const at = new Date(this.needs.now()).toISOString();
    if (done) {
      if (!another(r.steps, steps)) this.values(routines, r, values, at, null);
    } else {
      const join = joinSteps(
        r,
        { did: trail.steps, lost: trail.lost, why: stuck, first: taught.first },
        heard,
        seen,
      );
      if (!join) {
        if (now.over === 'done') this.note = NOTE.unsure;
        return;
      }
      const grown = join.added.length + join.gone.length > 0;
      const eyed = TeachAfter.eye(r.eyed ?? [], join.eyed, at, new Set(join.added.map(nameOf)));
      const next = grown
        ? routines.fixed(
            r,
            join.steps,
            { how: 'continued', what: fixedSay(join.added, join.gone) },
            {
              ...{ added: join.added.map(nameOf), fresh: true },
              ...(proof ? { proof } : {}),
            },
          )
        : r;
      const kept = routines.keep(next, { eyed: eyed.length > 0 ? eyed : undefined });
      this.values(routines, kept, values, at, grown ? (kept.fixes?.[0]?.what ?? null) : null);
      if (!grown && !this.learned && now.over === 'done') this.note = NOTE.none;
    }
  }

  /** 늘 고르던 것을 바꾼 칸: 처음이면 적어 두고, 두 번째면 할 때마다 정함으로 */
  private values(
    routines: RoutineBook,
    r: Routine,
    values: readonly Omit<Eyed, 'at'>[],
    at: string,
    said: string | null,
  ): void {
    const was = r.eyed ?? [];
    const twice = values.filter((v) => was.some((e) => e.kind === 'value' && e.on === v.on));
    const on = new Set(twice.map((v) => v.on));
    const eyed = TeachAfter.eye(was, values, at, on);
    let now = r;
    const what = twice.map((v) => valueSay(v.on)).join(' ');
    if (twice.length > 0) {
      const steps = r.steps.map((s) => (on.has(fieldOf(s) ?? '') ? TeachAfter.free(s) : s));
      now = routines.fixed(r, steps, { how: 'continued', what });
    }
    if (values.length > 0) now = routines.keep(now, { eyed: eyed.length > 0 ? eyed : undefined });
    const say = [said, what].filter(Boolean).join(' ');
    if (say) this.learned = { id: RoutineBook.id(now), say };
  }

  private static free(s: RoutineStep): RoutineStep {
    if ('type' in s) return { type: s.type };
    if (!('press' in s)) return s;
    return { ...s, each: true, was: s.press };
  }

  /** 본 것에 더한다. 이미 고친 것은 뺀다 */
  private static eye(
    was: readonly Eyed[],
    more: readonly Omit<Eyed, 'at'>[],
    at: string,
    done: ReadonlySet<string>,
  ): readonly Eyed[] {
    const fresh = more.filter((m) => !done.has(m.on)).map((m) => ({ ...m, at }));
    const old = was.filter(
      (e) => !done.has(e.on) && !fresh.some((m) => m.on === e.on && m.kind === e.kind),
    );
    return [...fresh, ...old];
  }

  private may(url: string): boolean {
    try {
      this.needs.check(url);
      return /^https?:/.test(url);
    } catch {
      return false;
    }
  }

  private show(): void {
    const { now, learned, note } = this;
    // 배웠다는 말은 앱의 자동화 화면에도 남는다: 떠 있는 O.D에는 잠깐만
    if ((learned || note) && this.told !== (learned ?? note)) {
      const told = learned ?? note;
      this.told = told;
      void this.needs.wait(TOLD_MS).then(() => {
        if (this.told === told) this.ok();
      });
    }
    if (!learned && !note) this.told = null;
    this.changed({
      // 듣기 시작한 것만 보고 있다고 한다
      now: now?.watch
        ? {
            name: now.routine.feature,
            stuck: now.run.done ? null : (now.run.stuck.split('\n').find((l) => l.trim()) ?? ''),
            lines: now.watch.seen.map(seenLine),
          }
        : null,
      ...{ learned, note },
    });
  }
}
