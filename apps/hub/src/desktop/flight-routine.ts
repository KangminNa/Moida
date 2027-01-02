import type { NotePlace } from '../note-book';
import type { Proof, Routine, RoutineBook, RoutineStep } from '../routine-book';
import { DeskPolicy } from './desk-policy';
import { FlightProof, type Skipped } from './flight-proof';
import { FlightSheet, TAUGHT } from './flight-sheet';
import { actLabel, type PilotAct, type PilotAnswer } from './pilot-answer';
import type { PilotReading } from './pilot-reading';

// 배운 순서로 누르기 (D1c-2 2026-12-24, docs/허브.md 5m장). 기능 하나를 해내면 앱이 실제로 누른 순서를 이 컴퓨터에 두고,
// 다음에 같은 기능이면 모델이 이번 일의 값으로 채운 순서(play)를 이름으로 누른다. 화면을 한 번씩 보지 않으니 빠르지만
// 값이 틀려도 모르므로, 저장 · 예약 · 등록 앞에서는 꼭 멈춰 모델이 화면을 보고 "go"를 내야 누른다.
// 모델이 낸 답이 아니라 한 것만 배운다: 화면이 바뀌어 버린 답까지 배우면 글이 두 번 들어간다

/** 이 이름을 누르기 앞에서 멈춘다. 넘치게 걸리면 한 번 더 볼 뿐이고, 모자라면 틀린 값이 저장된다 */
const COMMIT =
  /저장|예약|등록|추가|올리기|게시|발행|제출|신청|완료|적용|변경|만들기|생성|승인|요청|상태|보내|전송|결제|주문하기|삭제|\b(save|submit|apply|done|add|create|update|post|publish|book|reserve|send|order|pay|delete|finish)\b/i;

/** 입력 창을 열거나 안내를 닫는 단추일 때가 많다. 뒤에 저장이 또 있으면 멈추지 않고, 없으면 이것이 저장이다 */
const MAYBE = /수정|확인|\b(edit|ok|confirm)\b/i;

/** 순서 바로 뒤에 붙인다. 규칙에만 적으면 작은 모델은 순서를 보고도 한 단계씩 한다 (2026-12-24 잼: 네 번 가운데 0번) */
const USE_IT =
  '이번 답은 do를 비우고 play에 이 차례를 이번 할 일의 값으로 바꿔 끝까지 적으세요. 아직 화면에 없는 것도 적습니다: 앱이 차례로 나올 때까지 기다립니다.';

/** 글로 보는 모델에게 (Chrome 직접 연결, 8n-2장): 누를 것을 이름과 번호로 받으니 play 없이 그대로 따라 한다 */
const BY_NUMBER =
  '이번 답의 do에 이 차례를 이번 할 일의 값으로 바꿔 끝까지 한 번에 적으세요. 목록에 있는 것은 번호로, 아직 없는 것은 이 이름 그대로 적습니다: 앱이 나올 때까지 기다립니다. 쓰기와 고르기는 화면의 처음 값이 이미 맞아 보여도 하나도 빠뜨리지 않습니다. [받는 사람]은 찾아 쓴 데서 끊고, 뜬 것을 본 다음 답에서 고릅니다. 목록이 이 차례와 다르면 목록을 따릅니다.';

/** 할 일의 이름을 모를 때 보여 주는 해낸 일의 수와, 한 줄의 길이 */
const KNOWN_MAX = 12;
const KNOWN_LINE = 500;
/** 사람이 보여 준 것은 끝까지 준다 */
const KNOWN_TAUGHT = 1200;

/** 배우는 순서의 길이. 넘으면 배우지 않는다 */
const STEPS_MAX = 40;
/** 이보다 긴 이름은 단추가 아니라 줄의 글이다 */
const NAME_MAX = 80;

export class FlightRoutine {
  private readonly steps: RoutineStep[] = [];
  /** 순서를 배운 자리. 도중에 다른 앱 · 사이트로 옮겨 가면 배우지 않는다 */
  private place: NotePlace | null = null;
  private learnable = true;
  /** 모델에게 보여 준 순서 */
  private shown: Routine | null = null;
  private told = false;
  /** 모델이 채운 순서에서 아직 하지 않은 것 */
  private left: readonly PilotAct[] = [];
  /** 이번 차례에 이어서 할 것 가운데 아직 하지 않은 것 */
  private now: readonly PilotAct[] = [];
  /** 멈춘 순서의 나머지. 모델이 막힌 곳을 지나면 다시 play로 내게 알린다 */
  private rest: readonly PilotAct[] = [];
  /** 이번 차례에 모델이 눌렀다: 굴리기만 했으면 아직 막힌 곳이다 */
  private pressed = false;
  private playing = false;
  private played = false;
  private missed = false;
  /** 글로 보는 모델이 순서를 받고 끝까지 했다 */
  private followed = false;
  /** 글로 보는 길에서 보낸 것 (page-trail.ts) */
  delivered: PilotReading['delivered'] = null;
  private readonly count = { all: 0, named: 0, routine: 0 };
  /** 이름으로 이어 누를 수 없는 일(보내기 · 두 번 누르기)과 막힌 곳 */
  private readonly sheet: FlightSheet;
  /** 결과 글과 헛누른 것 (글로 보는 길) */
  readonly proof: FlightProof;
  /** Moda가 기능을 골라 줬다 */
  private readonly given: boolean;

  constructor(
    private readonly book: RoutineBook | null,
    private feature: string | null,
    goal = '',
  ) {
    this.sheet = new FlightSheet(book, feature, goal);
    this.proof = new FlightProof(book);
    this.given = feature !== null;
  }

  /** 새 모델이 처음 읽는다. 앞 모델이 막혔으면 헛누른 것이 섞였다: 배우지 않는다 */
  begin(place: NotePlace | null, again: boolean): string {
    this.told = false;
    // 글로 하던 길이 막혀 화면으로 넘어왔다
    this.followed = false;
    if (again) {
      this.learnable = false;
      this.stop();
    }
    return this.more(place);
  }

  /** 글로 보는 모델에게 줄 순서 */
  page(place: NotePlace | null): string {
    const text = this.more(place, BY_NUMBER);
    if (text && this.shown) this.followed = true;
    if (this.told || this.sheet.named) return text;
    const known = this.known(place);
    this.told = known !== '';
    return known;
  }

  /** 그 자리에서 전에 해낸 일들. 어느 것인지는 일하는 모델이 고른다 (8n-3장) */
  private known(place: NotePlace | null): string {
    const list = (place && this.book?.at(place)) || [];
    if (list.length === 0) return '';
    const line = (r: Routine) =>
      `- ${r.feature}: ${FlightRoutine.words(r.steps)}`.slice(
        0,
        r.taught ? KNOWN_TAUGHT : KNOWN_LINE,
      );
    const some = list.slice(0, KNOWN_MAX);
    const taught = some.filter((r) => r.taught);
    return [
      '여기서 전에 해낸 일:',
      ...some.map(line),
      ...(taught.length > 0
        ? [`${taught.map((r) => `"${r.feature}"`).join(' · ')}: ${TAUGHT}`]
        : []),
    ].join('\n');
  }

  /** 일하는 모델이 이 일에 이름을 붙였다 (Moda가 기능을 고르지 않았을 때). 이 이름으로 배우고, 다음에 찾는다 */
  call(name: string, place: NotePlace | null): void {
    if (this.sheet.named) return;
    const saved = (place && this.book?.find(place, name)) || null;
    this.feature = name;
    this.sheet.call(name, saved);
    if (!saved || saved.steps.length === 0 || FlightSheet.is(saved.steps)) return;
    this.shown = saved;
    this.followed = true;
  }

  /** 지금 자리의 순서. 이 모델에게 아직 알리지 않았을 때만 */
  more(place: NotePlace | null, how: string | null = null): string {
    if (this.told) return '';
    const sheet = this.sheet.lines(place, how ?? undefined);
    const saved = place && this.feature ? this.book?.find(place, this.feature) : null;
    this.told = sheet !== '' || !!saved;
    if (!saved || saved.steps.length === 0 || FlightSheet.is(saved.steps)) return sheet;
    this.shown = saved;
    return `${sheet}${sheet && '\n'}순서 (${this.feature}, 전에 해낸 차례): ${FlightRoutine.words(saved.steps)}. ${FlightSheet.how(saved, how ?? USE_IT)}`;
  }

  /** 이번 차례에 할 동작. play면 확인할 곳의 바로 앞까지 */
  next(plan: PilotAnswer): readonly PilotAct[] {
    const { play } = plan;
    if (Array.isArray(play)) this.left = play;
    else if (play !== 'go') this.stop();
    this.playing = play !== null && this.left.length > 0;
    this.pressed = false;
    if (!this.playing) return plan.acts;
    this.played = true;
    this.rest = [];
    // 첫 동작은 모델이 방금 이 화면을 보고 낸 것이다
    const until = this.left.findIndex((a, i) => i > 0 && this.commits(a, i));
    const now = this.left.slice(0, until < 0 ? undefined : until);
    this.left = this.left.slice(now.length);
    this.now = now;
    return now;
  }

  /** 동작 하나를 했다. name은 그 자리의 접근성 이름 */
  did(act: PilotAct, name: string, place: NotePlace | null): void {
    this.sheet.did(act, name, place);
    if (this.playing) this.now = this.now.slice(1);
    else this.pass(act, name);
    if (act.kind === 'click' || act.kind === 'press') {
      this.count.all += 1;
      if (name) this.count.named += 1;
      if (this.playing) this.count.routine += 1;
    }
    if (['scroll', 'wait', 'zoom'].includes(act.kind)) return;
    // 창 · 탭을 여는 것은 일의 앞머리에서만: 순서는 그 뒤부터다
    if ((act.kind === 'open' || act.kind === 'tab') && this.steps.length === 0) return;
    this.place ??= place;
    const step = FlightRoutine.step(act, name, this.steps);
    const here = place?.app === this.place?.app && place?.site === this.place?.site;
    if (!step || !place || !here || this.steps.length >= STEPS_MAX) this.learnable = false;
    else this.steps.push(step);
  }

  /** 동작 하나를 못 했다 */
  missedAct(act: PilotAct, place: NotePlace | null): void {
    this.sheet.failed(act, place);
  }

  /** 차례가 끝나고 화면을 다시 봤다 */
  turned(moved: boolean, code: string | null): void {
    this.sheet.turned(moved, code);
  }

  /** 이번 차례의 동작이 끝났다. 모델에게 이어 할 말 */
  after(failed: string | null): string {
    if (!this.playing) {
      // 하나 남았으면 do로 하는 것과 같다
      if (failed || !this.pressed || this.rest.length < 2) return '';
      return ` 막힌 곳을 지났으면 남은 것은 이번 값으로 play에 한 번에 냅니다: ${this.rest.map(actLabel).join(' / ')}.`;
    }
    this.playing = false;
    // 막혔으면 막힌 것의 다음부터
    const ahead = [...(failed ? this.now.slice(1) : []), ...this.left];
    const rest = ahead.map(actLabel).join(' / ');
    if (failed) {
      this.stop(true);
      this.rest = ahead;
      return ` 순서를 여기서 멈췄습니다. 못 한 것은 지금 화면을 보고 do로 합니다(목록에 안 보이면 굴립니다).${rest ? ` 그 뒤 남은 것은 play로 다시 냅니다: ${rest}.` : ''}`;
    }
    const [next] = this.left;
    if (!next) return ' 순서를 끝까지 했습니다. 끝난 모습인지 화면에서 확인하세요.';
    return ` 다음은 ${actLabel(next)}입니다. 화면에 들어간 값(날짜 · 이름 · 수 · 글)을 할 일과 하나씩 견주세요. 모두 같으면 "play":"go", 하나라도 다르거나 확인할 수 없으면 do로 고칩니다. 남은 것: ${rest}.`;
  }

  /** 지금까지 배운 칸 수 */
  get length(): number {
    return this.steps.length;
  }

  /** 전의 순서를 그대로 따라 했으면 앱이 믿는 결과 글 */
  result(): Proof | null {
    if (!this.learnable) return null;
    this.adopt();
    return this.shown && this.followed ? this.proof.result(this.shown, this.steps) : null;
  }

  /** 전에는 채웠는데 이번에는 아직인 칸 */
  skipped(save: string): readonly Skipped[] {
    return this.proof.skipped(this.shown, this.place, this.steps, save);
  }

  agree(name: string): void {
    this.proof.agree(name);
  }

  /** 모델이 이름을 조금 다르게 붙였어도 차례가 같으면 그 일이다 */
  private adopt(): void {
    if (this.shown || this.given || !this.place) return;
    const same = this.proof.same(this.place, this.steps);
    if (!same || FlightSheet.is(same.steps)) return;
    this.feature = same.feature;
    this.sheet.call(same.feature, same);
    this.shown = same;
    this.followed = true;
  }

  /** 일이 끝났다 */
  end(done: boolean, sent: PilotReading['delivered'] = null): void {
    if (done && this.learnable && this.proof.seen) this.adopt();
    const was = this.shown;
    this.finish(done, sent);
    const now = this.place && this.feature ? this.book?.find(this.place, this.feature) : null;
    if (now && this.learnable && !sent && !this.delivered)
      this.proof.settle(was, now, this.steps, done);
  }

  private finish(done: boolean, sent: PilotReading['delivered']): void {
    this.stop();
    if (this.sheet.end(done, sent ?? this.delivered)) return;
    const again = done && this.learnable && this.steps.length > 0 ? this.steps : null;
    if (!this.book || !this.feature) return;
    if (!this.shown) {
      if (again && this.place) this.book.learn(this.place, this.feature, again);
    } else if (done && this.followed) {
      // 따라 하다가 더 짧은 차례를 찾았으면 그것으로 바꾼다. 칸을 빠뜨려 짧아진 것은 아니다
      const put = FlightProof.fields(again ?? []);
      const whole = [...FlightProof.fields(this.shown.steps)].every((f) => put.has(f));
      if (again && whole && this.place && again.length < this.shown.steps.length)
        this.book.learn(this.place, this.feature, again, this.shown.ok + 1);
      else this.book.hit(this.shown);
    } else if (done && this.played && !this.missed) this.book.hit(this.shown);
    // 고친 차례를 따라 하다가 누를 것이 없어 멈췄다 (8r-3장)
    else if (this.followed && this.shown.fresh && this.proof.broke)
      this.book.miss(this.shown, null);
    // 순서를 보고도 쓰지 않고 해냈으면 순서가 화면과 맞지 않는 것이다
    else if (done || this.played) this.book.miss(this.shown, again);
  }

  /** 어느 일을 어디까지 했나 (8r-3장). 이름을 모르고 멈췄으면 그 자리의 일들 */
  trail(at: NotePlace | null = this.place) {
    const { shown, steps, proof } = this;
    return { shown, known: (at && this.book?.at(at)) || [], steps, lost: proof.missing };
  }

  view(): Record<string, unknown> {
    return this.count.all > 0 ? { presses: this.count } : {};
  }

  /** 모델이 직접 한 것은 남은 것에서 지운다. 저장까지 했으면 순서는 끝났다 */
  private pass(act: PilotAct, name: string): void {
    const press = act.kind === 'click' || act.kind === 'press';
    if (press) this.pressed = true;
    const at = this.rest.findIndex((a) =>
      a.kind === 'press' ? press && [name, act.on].includes(a.on) : a.kind === act.kind,
    );
    if (at >= 0) this.rest = this.rest.slice(at + 1);
    if (press && FlightRoutine.commit(name || act.on)) this.rest = [];
  }

  /** 남은 순서를 그만둔다 */
  private stop(failed = false): void {
    if (failed || this.left.length > 0) this.missed = true;
    this.left = [];
  }

  private commits(act: PilotAct, at: number): boolean {
    if (act.kind === 'key') return act.key === 'enter' && act.why !== 'search';
    if (act.kind !== 'press') return false;
    if (act.check || FlightRoutine.commit(act.on)) return true;
    const later = this.left.slice(at + 1);
    const saves = (a: PilotAct) => a.kind === 'press' && (a.check || FlightRoutine.commit(a.on));
    if (MAYBE.test(act.on)) return !later.some(saves);
    // 이름으로 알 수 없으면 마지막 누름이 끝내는 단추다
    const presses = this.left.flatMap((a, i) => (a.kind === 'press' ? [{ a, i }] : []));
    return presses.at(-1)?.i === at && !presses.some(({ a }) => FlightRoutine.commit(a.on));
  }

  /** 사람이 보여 준 일이 이것을 누르고 끝났다: 이름이 "Schedule"이어도 저장이다 */
  ends(name: string): boolean {
    const known = (this.place && this.book?.at(this.place)) || [];
    return known.some(({ taught, steps }) => {
      const last = steps.at(-1);
      return taught && !!last && 'press' in last && last.press === name;
    });
  }

  /** 사람이 보여 준 차례에서 이것을 하기 바로 앞에 누른 것들. 저장은 모델이 적을 때만 누른다 */
  ahead(name: string, field: boolean): readonly string[] {
    const known = (this.place && this.book?.at(this.place)) || [];
    return known.flatMap(({ taught, steps }) =>
      steps.flatMap((s, i) => {
        const was = steps[i - 1];
        // 같은 이름의 메뉴와 칸은 다른 것이다
        const own = FlightProof.field(s);
        const on = field ? own : own === null && 'press' in s ? s.press : null;
        if (!taught || on !== name || !was || !('press' in was)) return [];
        const plain = !was.from && !was.each && !was.row && !was.as;
        return plain && !FlightRoutine.commit(was.press) ? [was.press] : [];
      }),
    );
  }

  static commit(name: string): boolean {
    return COMMIT.test(name) || DeskPolicy.riskyName(name);
  }

  /** 한 동작 → 순서의 한 칸. 이름 없이 누른 것 · 보내기 · 두 번 누르기는 이름으로 다시 할 수 없다 */
  private static step(
    act: PilotAct,
    name: string,
    steps: readonly RoutineStep[],
  ): RoutineStep | null {
    switch (act.kind) {
      case 'press':
        return {
          press: act.on,
          ...(act.row ? { row: true } : {}),
          ...(act.from ? { from: act.from } : {}),
        };
      case 'click': {
        const on = [name, act.on].find((n) => n && n.length <= NAME_MAX);
        return on ? { press: on } : null;
      }
      case 'type': {
        const field = steps.findLast((s) => 'press' in s);
        return { type: name || (field && 'press' in field ? field.press : '') };
      }
      case 'key':
        // 글자 하나는 친 글이다
        return act.key.length > 1 ? { key: act.key, why: act.why } : null;
      default:
        return null;
    }
  }

  /** 순서를 한 줄로. 잇달아 같은 것은 횟수로 묶는다 (몇 번인지는 이번 화면에서 다시 센다) */
  private static words(steps: readonly RoutineStep[]): string {
    const out: { text: string; times: number }[] = [];
    for (const s of steps) {
      const text = FlightRoutine.word(s);
      const last = out.at(-1);
      if (last?.text === text) last.times += 1;
      else out.push({ text, times: 1 });
    }
    return out
      .map((o, i) => `${i + 1}. ${o.text}${o.times > 1 ? ` (그때는 ${o.times}번)` : ''}`)
      .join(' / ');
  }

  private static word(s: RoutineStep): string {
    return FlightSheet.word(s);
  }
}
