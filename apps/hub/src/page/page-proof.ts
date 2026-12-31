import { createHash } from 'node:crypto';
import { DeskPolicy } from '../desktop/desk-policy';
import type { FlightRoutine } from '../desktop/flight-routine';
import type { Proof } from '../routine-book';
import { DRAGGED, type PageAct } from './page-answer';
import { PageCheck } from './page-check';
import type { PageItem } from './page-shapes';
import type { PageView } from './page-view';
import { PageWaste } from './page-waste';

// 끝났는지 앱이 확인하기 (docs/허브.md 8n-7장). 모델이 두 번 확인한 결과 글("임시 보관했습니다")이 같은 차례 뒤에 똑같이
// 새로 나오면 모델에게 한 번 더 묻지 않고 끝낸다. 처음 보는 글이 하나라도 있거나 조금이라도 다르면 모델이 본다

const DONE =
  /(했|됐|었|였|꿨|렸)(습니다|어요|음)|완료|성공|\b(saved|success\w*|created|updated|completed?)\b/i;
const BAD =
  /실패|오류|에러|못|않|없|필수|입력하|확인하|다시|주의|경고|초과|반려|fail|error|invalid|required|warning|unable|cannot/i;
/** 페이지에서 알아내거나 답해야 하는 일은 모델이 본다 */
const READS = /알려|읽어|몇|얼마|언제|누구|보여|요약|찾아|확인해|정리해|\?/;
/** 결과 글을 기다리는 시간 · 다시 보는 사이 · 나온 뒤에 더 보는 시간: 됐다고 했다가 바꾸는 페이지가 있다 (ms) */
const LATE_MS = 1500;
const POLL_MS = 90;
const HOLD_MS = 1000;
/** 새로 나온 줄이 이보다 많으면 결과 글이 아니라 다른 화면이다 */
const FRESH_MAX = 20;

export class PageProof {
  readonly check: PageCheck;
  private readonly waste: PageWaste;
  private readonly wrote: string[] = [];
  private last: { readonly kind: PageAct['kind']; readonly name: string } | null = null;
  /** 마지막으로 누르기 앞의 줄 */
  private were: ReadonlySet<string> = new Set();
  /** 앱이 끝내지 않은 까닭 (기록에 남으니 페이지의 글은 적지 않는다) */
  why = '';

  constructor(
    private readonly view: PageView,
    private readonly routine: FlightRoutine,
    private readonly goal: string,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {
    this.check = new PageCheck(view, routine, goal);
    this.waste = new PageWaste(view);
  }

  start(): void {
    this.waste.start();
  }

  /** 누르기 바로 앞. 고칠 것이 있으면 모델에게 할 말 */
  async before(name: string): Promise<string | null> {
    if (this.view.tab.dialog) return null;
    const off = await this.check.before(name);
    if (off) return off;
    this.waste.before();
    this.were = this.lines();
    return null;
  }

  /** 동작 하나를 했다. item은 값을 넣은 칸 */
  did(act: PageAct, did: string, item: PageItem | null): void {
    if (['find', 'wait', 'scroll', 'dialog'].includes(act.kind)) return;
    const name = act.kind === 'choose' ? (did.split(DRAGGED)[0] ?? '') : did;
    if (PageCheck.puts(act) && item) {
      this.check.put(item, name, act.text);
      if (act.kind === 'fill' && act.text.trim().length > 1) this.wrote.push(act.text.trim());
    }
    this.waste.did(act.kind === 'press', name);
    this.last = { kind: act.kind, name };
  }

  /** 동작 뒤 멈춘 페이지 */
  async after(): Promise<void> {
    if (this.view.tab.dialog) return;
    const { last } = this;
    if (last?.kind === 'press' || last?.kind === 'key')
      await this.check.pressed(last.kind === 'press' && PageCheck.saves(last.name));
    this.waste.look();
  }

  /** 저장하면 사라지는 단추가 있다. 둘째 일에서 찾아 헤매지 않게 어디서 나왔는지 알려 준다 */
  lost(name: string): string {
    const from = this.waste.opener(name);
    return from ? `\n아까 "${name}"은(는) "${from}"을(를) 누르니 나왔습니다` : '';
  }

  /** 모델이 끝났다고 확인했거나 앱이 확인했다: 다음에 쓸 것을 순서에 넘긴다 */
  kept(): void {
    const { proof } = this.routine;
    proof.seen = this.seen();
    proof.wasted = this.waste.count === this.routine.length ? this.waste.list() : new Set();
  }

  /** 앱이 끝내도 되는가. 되면 그 결과 글 */
  async result(): Promise<string | null> {
    this.why = '';
    const known = this.routine.result();
    if (!known || READS.test(this.goal)) return null;
    this.why = await this.differs(known);
    // 가린 자리는 사람이 읽게 바꾼다
    return this.why ? null : (known.lines[0]?.replace(/\{쓴 글\}|#/g, '…') ?? null);
  }

  private async differs(known: Proof): Promise<string> {
    if (this.check.odd) return '칸의 값이 바뀜';
    if (!this.presses()) return '마지막이 누르기가 아님';
    const strange = () => this.fresh().some((l) => !known.seen.includes(PageProof.key(l)));
    for (let used = 0; ; used += POLL_MS) {
      if (this.view.tab.dialog) return '확인 창이 뜸';
      const now = this.fresh();
      if (known.lines.every((l) => now.includes(l))) break;
      if (used >= LATE_MS) return '결과 글이 나오지 않음';
      await this.wait(POLL_MS);
      await this.view.read();
    }
    if (strange()) return '처음 보는 글이 있음';
    for (let used = 0; used < HOLD_MS; used += POLL_MS) {
      await this.wait(POLL_MS);
      await this.view.read();
      if (this.view.tab.dialog || strange()) return '결과 글 뒤에 다른 글이 나옴';
    }
    return '';
  }

  /** 마지막이 저장이다. 보내기 · 결제 · 지우기는 늘 모델이 본다 */
  private presses(): boolean {
    const { last } = this;
    if (last?.kind !== 'press') return false;
    return !DeskPolicy.riskyName(last.name) && !DeskPolicy.outgoing(last.name);
  }

  /** 끝난 화면에 새로 나온 줄. 됐다는 글만 그대로 두고 나머지는 견줄 수만 있게 줄여 둔다 */
  private seen(): Omit<Proof, 'n'> | null {
    const fresh = this.fresh();
    if (!this.presses() || fresh.length === 0 || fresh.length > FRESH_MAX) return null;
    const lines = fresh.filter((l) => DONE.test(l) && !BAD.test(l));
    return { lines, seen: fresh.map(PageProof.key) };
  }

  private fresh(): string[] {
    return [...this.lines()].filter((l) => !this.were.has(l));
  }

  /** 번호 · 값 · 이번에 쓴 글 · 숫자를 가린 줄 */
  private lines(): ReadonlySet<string> {
    const wrote = [...this.wrote].sort((a, b) => b.length - a.length);
    const plain = (line: string) =>
      wrote
        .reduce(
          (out, w) => out.replaceAll(w, '{쓴 글}'),
          line
            .replace(/\[\d+\]/g, '[#]')
            .replace(/ 값="[^"]*"/g, '')
            .replace(/ (켜짐|꺼짐|고름|펼침|못 누름)/g, ''),
        )
        .replace(/\d[\d.,:/-]*/g, '#')
        .trim();
    return new Set(this.view.lines.map(plain).filter(Boolean));
  }

  private static key(line: string): string {
    return createHash('sha256').update(line).digest('hex').slice(0, 12);
  }
}
