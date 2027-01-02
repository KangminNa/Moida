import type { NotePlace } from '../note-book';
import type { Proof, Routine, RoutineBook, RoutineStep } from '../routine-book';
import { FlightSheet } from './flight-sheet';

// 배운 순서에 붙는 결과 글과 줄인 차례 (docs/허브.md 8n-7장). 결과 글은 모델이 두 번 확인한 뒤에만 믿고,
// 헛누른 것을 뺀 차례는 그대로 한 번 해내야 굳힌다. 막히면 줄이기 전으로 되돌리고 다시 줄이지 않는다

/** 모델이 이만큼 확인한 결과 글을 앱이 믿는다 */
const SURE = 2;
const SEEN_MAX = 40;

export interface Skipped {
  readonly name: string;
  /** 고르는 목록 (아니면 글 칸) */
  readonly choose: boolean;
}

export class FlightProof {
  /** 끝난 화면에서 새로 나온 줄. 남길 것이 없으면 null */
  seen: Omit<Proof, 'n'> | null = null;
  /** 헛누른 자리 */
  wasted: ReadonlySet<number> = new Set();
  /** 하다가 못 한 것이 있다 · 그 가운데 누를 것이 없었던 것 */
  broke = false;
  private lost = false;
  /** 누르려는데 없던 이름 (8r-3장) */
  readonly missing = new Set<string>();
  /** 고르지 않았지만 처음 값이 이번 할 일의 값인 칸 */
  private readonly agreed: RoutineStep[] = [];

  constructor(private readonly book: RoutineBook | null) {}

  failed(code: string | null, at: unknown = null): void {
    this.broke = true;
    if (code === 'not_found' && typeof at === 'string') this.missing.add(at);
    if (code === 'not_found' || code === 'loading') this.lost = true;
  }

  agree(name: string): void {
    if (!this.agreed.some((s) => FlightProof.field(s) === name))
      this.agreed.push({ press: name, from: name });
  }

  /** 이름은 달라도 같은 차례로 해낸 일 */
  same(place: NotePlace, steps: readonly RoutineStep[]): Routine | null {
    return this.book?.at(place).find((r) => this.like(steps, r.steps)) ?? null;
  }

  /** 그 순서를 그대로 따라 했으면 앱이 믿는 결과 글 */
  result(r: Routine, steps: readonly RoutineStep[]): Proof | null {
    const { proof } = r;
    if (!proof || proof.n < SURE || proof.lines.length === 0 || this.broke) return null;
    return this.like(steps, r.steps) ? proof : null;
  }

  /** 이 단추로 끝나는 전의 일에서는 채웠는데 이번에는 아직인 칸 */
  skipped(
    shown: Routine | null,
    place: NotePlace | null,
    steps: readonly RoutineStep[],
    save: string,
  ): readonly Skipped[] {
    const mine = FlightProof.fields(steps);
    const ends = (r: Routine) => {
      const last = r.steps.at(-1);
      return !!last && 'press' in last && !last.from && last.press === save;
    };
    // 이름을 모르면, 이번에 채운 칸이 모두 들어 있는 일
    const fits = (r: Routine) => {
      const all = FlightProof.fields(r.steps);
      return ends(r) && mine.size > 0 && [...mine].every((f) => all.has(f));
    };
    const known = shown ?? (place && this.book?.at(place).find(fits));
    if (!known || !ends(known)) return [];
    return known.steps.flatMap((s) => {
      const name = FlightProof.field(s);
      return name && !mine.has(name) ? [{ name, choose: 'press' in s }] : [];
    });
  }

  /** 일이 끝난 뒤. was는 시작할 때의 순서, now는 방금 적은 순서 */
  settle(was: Routine | null, now: Routine, steps: readonly RoutineStep[], done: boolean): void {
    const { book } = this;
    if (!book) return;
    if (was?.full && this.lost) {
      book.keep(now, { steps: was.full, full: undefined, proof: undefined, tight: true });
      return;
    }
    if (!done) return;
    let r = now;
    if (was?.full && !this.broke && this.like(steps, was.steps))
      r = book.keep(r, { full: undefined });
    else if (!was && !r.tight && this.wasted.size > 0 && r.steps.length === steps.length)
      r = book.keep(r, { steps: r.steps.filter((_, i) => !this.wasted.has(i)), full: r.steps });
    const { seen } = this;
    if (!seen) return;
    const { proof } = r;
    const again = proof?.lines.filter((l) => seen.lines.includes(l)) ?? [];
    const next =
      proof && again.length > 0
        ? {
            lines: again,
            seen: [...new Set([...proof.seen, ...seen.seen])].slice(0, SEEN_MAX),
            n: proof.n + 1,
            answer: proof.answer
              ? seen.answer && proof.answer.filter((m) => seen.answer?.includes(m))
              : seen.answer,
          }
        : { ...seen, n: 1 };
    book.keep(r, { proof: next });
  }

  /** 누른 차례가 같고 채운 칸이 같다. 채운 차례 · 고른 값 · 이름 속의 숫자는 달라도 된다 */
  private like(steps: readonly RoutineStep[], saved: readonly RoutineStep[]): boolean {
    const put = (list: readonly RoutineStep[]) => [...FlightProof.fields(list)].sort().join('\n');
    return FlightProof.fits(steps, saved) && put([...steps, ...this.agreed]) === put(saved);
  }

  /** 누른 이름이 같다. 보여 준 차례의 "이번 할 일에 맞는 것"은 무엇을 눌렀든 같다 (8r-2장) */
  private static fits(steps: readonly RoutineStep[], saved: readonly RoutineStep[]): boolean {
    const plain = (list: readonly RoutineStep[]) =>
      list.filter((s) => FlightProof.field(s) === null);
    const word = (s: RoutineStep) =>
      'press' in s ? s.press.replace(/\d+/g, '#') : FlightSheet.word(s);
    const [did, was] = [plain(steps), plain(saved)];
    return (
      did.length === was.length &&
      was.every((w, i) => {
        const d = did[i];
        return !!d && (word(d) === word(w) || ('press' in w && !!w.each && 'press' in d));
      })
    );
  }

  /** 이 차례가 채우는 칸들 */
  static fields(steps: readonly RoutineStep[]): ReadonlySet<string> {
    return new Set(steps.flatMap((s) => FlightProof.field(s) ?? []));
  }

  static field(s: RoutineStep): string | null {
    if ('type' in s) return s.type;
    return 'press' in s && s.from ? s.from : null;
  }
}
