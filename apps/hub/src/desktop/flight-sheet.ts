import type { NotePlace } from '../note-book';
import type { Blocked, Routine, RoutineBook, RoutineStep } from '../routine-book';
import { whyOf } from '../run-did';
import { actLabel, type PilotAct } from './pilot-answer';
import { SheetNames, TEXT, TO } from './sheet-names';

// 정답지 (2026-12-28, docs/허브.md 5m-2장). 보내기나 두 번 누르기가 든 일은 이름으로 이어 누를 수 없어(flight-routine.ts)
// 전에는 배우지 못했다. 해낸 차례를 글로 남겨 다음에 보고 따라 하게 한다. 자리는 늘 지금 화면에서 찾고, 보내기 앞의 확인 창은 그대로다.
// 보내기는 보낸 글이 대화창에 뜬 것을 본 뒤에만 배운다. 받는 사람과 글은 빈칸으로 두고, 막힌 곳은 해내지 못했어도 남긴다

/** Moda가 기능을 고르지 않은 보내기의 이름 */
const SEND = '메시지 보내기';
/** 할 일이 보내기인가. "보낸 메시지 읽기"는 아니다 */
const SENDS =
  /보내(기|라|줘|주|고|세요|렴|자|야)|보낸다|답장(을 |하|해)|답해|전송(하|해)|\b(send|reply)\b/i;

const FOLLOW =
  '빈칸은 이번 할 일의 것으로 채웁니다. 이 차례대로 하고 자리는 지금 화면에서 찾습니다. 화면이 바뀌어야 다음 자리를 아는 곳에서만 끊고 나머지는 한 답의 do에 이어 냅니다. 보내기 뒤에는 같은 답에 대화창 아래쪽 zoom을 붙입니다. 화면이 이 차례와 다르면 화면을 따릅니다.';

const STEPS_MAX = 40;
/** 보여 줄 때마다 다르다고 한 것 */
const FITS = '이번 할 일에 맞는 것';

/** 사람이 보여 준 차례에 붙는 말 (8r-2장) */
export const TAUGHT =
  '사람이 직접 보여 준 차례입니다. 이번 할 일과 양식 · 메뉴 · 대상이 같은 일일 때만 따릅니다. 비슷해도 다른 일이면(법인카드와 개인) 앞부분만 참고하고 맞는 것을 찾습니다. 같은 일이면 첫 답에 끝까지 적습니다: 도중에 화면이 바뀌어도 앱이 다음 것이 나올 때까지 기다리니, 보려고 멈추거나 wait을 넣지 않습니다. 적힌 것이 전부입니다: "글 쓰기" 다음에 고르기가 적혀 있지 않으면 쓰기만 하면 되는 칸이니, 목록이 나올까 봐 멈추지 않습니다. "고르기"에 적힌 것은 할 일에 다른 말이 없으면 더 맞아 보이는 것이 있어도 그대로 고르고, 다른 말이 있으면 목록에 있는 것 가운데 맞는 것을 적힌 그대로 고릅니다. "이번 할 일에 맞는 것이 든 줄"은 {"row":"할 일에 적힌 말"}로 누릅니다. 쓸 글이나 "이번 할 일에 맞는 것"이 할 일에 없으면 짐작하지 말고 stuck에 무엇을 정해야 하는지 적습니다.';

const WHY: Readonly<Record<string, string>> = {
  not_found: '누를 곳을 못 찾음',
  loading: '기다려도 안 열림',
  blocked: '막힌 앱이거나 권한이 없음',
  gave_up: '여기까지 하고 멈춤',
};

interface Did {
  readonly act: PilotAct;
  readonly name: string;
}

/** 그 목록에 있던 것들 */
const among = (s: { readonly of?: readonly string[] }) =>
  s.of ? ` (목록: ${s.of.join(' · ')})` : '';

export class FlightSheet {
  private key: string | null;
  private readonly steps: Did[] = [];
  private turn: Did[] = [];
  /** 이번 차례에 못 한 동작 */
  private miss: Did | null = null;
  private readonly blocked: { readonly did: Did; readonly why: string }[] = [];
  private place: NotePlace | null = null;
  /** 도중에 다른 앱 · 사이트로 옮겨 갔다: 배우지 않는다 */
  private strayed = false;
  private shown: Routine | null = null;
  private last: Did | null = null;

  constructor(
    private readonly book: RoutineBook | null,
    feature: string | null,
    goal: string,
  ) {
    this.key = feature ?? (SENDS.test(goal) ? SEND : null);
  }

  get named(): boolean {
    return this.key !== null;
  }

  /** 일하는 모델이 이름을 붙였다. 전에 해낸 일이면 그것을 따라 한 것이다 */
  call(name: string, saved: Routine | null): void {
    this.key = name;
    if (saved && FlightSheet.is(saved.steps)) this.shown = saved;
  }

  /** 이 자리에 남긴 정답지와 막힌 곳. 이름으로 누르는 순서는 flight-routine.ts가 알린다 */
  lines(place: NotePlace | null, follow = FOLLOW): string {
    const saved = place && this.key ? this.book?.find(place, this.key) : null;
    if (!saved) return '';
    const sheet = FlightSheet.is(saved.steps);
    if (sheet) this.shown = saved;
    const stuck = (saved.stuck ?? []).filter((b) => b.why !== 'gave_up').map(FlightSheet.trouble);
    return [
      ...(sheet
        ? [
            `정답지 (${this.key}, 전에 해낸 차례): ${FlightSheet.words(saved.steps)}. ${FlightSheet.how(saved, follow)}`,
          ]
        : []),
      ...(stuck.length > 0
        ? [`전에 막힌 곳: ${stuck.join(' / ')}. 여기서는 다른 길로 합니다.`]
        : []),
    ].join('\n');
  }

  /** 동작 하나를 했다 */
  did(act: PilotAct, name: string, place: NotePlace | null): void {
    if (['scroll', 'wait', 'zoom'].includes(act.kind)) return;
    // 창 · 탭을 여는 것은 일의 앞머리에서만: 차례는 그 뒤부터다
    if (act.kind === 'open' || act.kind === 'tab') {
      if (this.steps.length > 0) this.strayed = true;
      return;
    }
    this.place ??= place;
    if (!place || place.app !== this.place?.app || place.site !== this.place.site)
      this.strayed = true;
    this.turn.push({ act, name });
  }

  /** 동작 하나를 못 했다 */
  failed(act: PilotAct, place: NotePlace | null): void {
    this.place ??= place;
    this.miss = { act, name: '' };
  }

  /** 차례 하나가 끝났다. 화면이 그대로면 한 것은 헛것이다 */
  turned(moved: boolean, code: string | null): void {
    const { turn, miss } = this;
    this.turn = [];
    this.miss = null;
    if (moved) this.steps.push(...turn);
    const at = miss ?? (moved ? null : turn.at(-1));
    if (turn.length > 0) this.last = turn.at(-1) ?? null;
    if (at) this.blocked.push({ did: at, why: code ? whyOf(code) : 'no_change' });
  }

  /** 일이 끝났다. sent는 보낸 것과, 그 글이 대화창에 뜬 것을 봤는지. true면 여기서 배웠다 */
  end(done: boolean, sent: { to: string; text: string; seen: boolean } | null): boolean {
    const { book, key, place } = this;
    if (!book || !key || !place) return false;
    const names = new SheetNames(this.steps, sent, key === SEND || sent !== null);
    const steps = names.steps(this.steps.map(({ act, name }) => [act, name] as const));
    const mine = FlightSheet.is(steps) || this.shown !== null;
    const good = done && !this.strayed && (sent === null || sent.seen) && steps.length <= STEPS_MAX;
    // 해낸 차례에 있는 것은 막힌 곳이 아니다
    const passed = new Set(steps.map(FlightSheet.word));
    const stuck: Blocked[] = [];
    const all = [
      ...this.blocked,
      ...(!done && this.blocked.length === 0 && this.last
        ? [{ did: this.last, why: 'gave_up' }]
        : []),
    ];
    for (const { did, why } of all) {
      const step = names.step(did.act, did.name);
      const at = step ? FlightSheet.word(step) : FlightSheet.plain(did.act);
      if (!passed.has(at) && !stuck.some((b) => b.at === at)) stuck.push({ at, why });
    }
    book.stuck(place, key, stuck, good ? passed : new Set());
    if (!mine) return false;
    // 막힌 곳을 적은 뒤의 것으로: 앞에 읽은 것을 쓰면 방금 적은 것이 지워진다
    const known = book.find(place, key);
    if (good && FlightSheet.is(steps)) {
      const shorter = !known || !FlightSheet.is(known.steps) || steps.length < known.steps.length;
      if (known && !shorter) book.hit(known);
      else book.learn(place, key, steps, (known?.ok ?? 0) + (this.shown ? 1 : 0));
    } else if (known && this.shown && !done && this.blocked.length > 0) book.miss(known, null);
    return true;
  }

  /** 보내기 · 두 번 누르기 · 끌기처럼 누르기가 아닌 것이 있으면 이름으로 이어 누르지 못한다 */
  static is(steps: readonly RoutineStep[]): boolean {
    return steps.some((s) => !('press' in s || 'type' in s || 'key' in s));
  }

  static how(r: Routine, follow: string): string {
    return r.taught ? `${TAUGHT} ${follow}` : follow;
  }

  static words(steps: readonly RoutineStep[]): string {
    return steps.map((s, i) => `${i + 1}. ${FlightSheet.word(s)}`).join(' / ');
  }

  static word(s: RoutineStep): string {
    const on = (name: string) => (name === TO ? name : `"${name}"`);
    if ('press' in s && s.each)
      return s.from ? `${on(s.from)}에서 ${FITS} 고르기${among(s)}` : `${FITS}이 든 줄 누르기`;
    if ('press' in s && s.from) return `${on(s.from)}에서 ${on(s.press)} 고르기${among(s)}`;
    if ('press' in s)
      return `${on(s.press)} 누르기${s.as ? ` ("as":"${s.as}")` : s.row ? ' (줄을 정해서)' : ''}`;
    if ('double' in s) return `${on(s.double)} 두 번 눌러 열기`;
    if ('right' in s) return `${on(s.right)} 오른쪽 클릭`;
    if ('file' in s) return `${on(s.file)}에 파일 넣기`;
    if ('drag' in s) return `${on(s.drag)}을(를) ${on(s.to)}(으)로 끌어서 옮기기`;
    if ('send' in s) return `보내기 (${s.send === 'enter' ? 'Enter' : '보내기 단추'})`;
    if ('type' in s) {
      if (s.type === TO || s.type === TEXT) return `${s.type} 쓰기`;
      if (s.always) return `"${s.type}"에 늘 "${s.always}" 쓰기`;
      return s.type ? `"${s.type}"에 글 쓰기` : '글 쓰기';
    }
    return `${s.key} 키${s.why ? ` (${s.why})` : ''}`;
  }

  static trouble(b: Blocked): string {
    return `${b.at}에서 ${WHY[b.why] ?? '화면이 그대로'}`;
  }

  /** 이름을 남기지 않을 동작의 말 */
  private static plain(act: PilotAct): string {
    if (act.kind === 'click' || act.kind === 'press') return '이름 모르는 곳 누르기';
    return act.kind === 'type' ? '글 쓰기' : actLabel(act);
  }
}
