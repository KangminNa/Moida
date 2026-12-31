import { createHash } from 'node:crypto';
import { DeskPolicy } from '../desktop/desk-policy';
import type { FlightRoutine } from '../desktop/flight-routine';
import type { Proof } from '../routine-book';
import { DRAGGED, type PageAct } from './page-answer';
import { PageCheck } from './page-check';
import { PageSent, type SentState } from './page-sent';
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
/** 서버가 됐다고 답한 뒤에 더 보는 시간 (ms) */
const SURE_MS = 180;
/** 새로 나온 줄이 이보다 많으면 결과 글이 아니라 다른 화면이다 */
const FRESH_MAX = 20;

export class PageProof {
  readonly check: PageCheck;
  private readonly waste: PageWaste;
  private readonly sent: PageSent;
  private readonly wrote: string[] = [];
  private last: { readonly kind: PageAct['kind']; readonly name: string } | null = null;
  /** 마지막으로 누르기 앞의 줄 */
  private were: ReadonlySet<string> = new Set();
  /** 마지막으로 누른 저장. 그 뒤에 다른 것을 하면 비운다 */
  private saved: string | null = null;
  /** 이 저장의 답 가운데 모델에게 알린 것 · 확인하지 않고 끝내려는 것을 말렸다 */
  private told: SentState = 'none';
  private held = false;
  /** 앱이 끝내지 않은 까닭 (기록에 남으니 페이지의 글은 적지 않는다) */
  why = '';

  constructor(
    private readonly view: PageView,
    private readonly routine: FlightRoutine,
    private readonly goal: string,
    private readonly wait: (ms: number) => Promise<unknown>,
    private readonly signal: AbortSignal,
  ) {
    this.check = new PageCheck(view, routine, goal);
    this.waste = new PageWaste(view);
    this.sent = new PageSent(view, wait);
  }

  start(): void {
    this.waste.start();
    this.sent.start();
  }

  /** 저장의 답을 기다린다. 기다렸으면 true */
  answered(): Promise<boolean> {
    return this.sent.answered(this.signal);
  }

  /** 이어서 하던 차례를 여기서 멈출 까닭 */
  halt(): string | null {
    return ['failed', 'waiting'].includes(this.sent.state) ? this.reply() || null : null;
  }

  /** 모델에게 알릴 저장의 답. 같은 것은 한 번만 */
  reply(): string {
    const { saved, sent } = this;
    if (saved === null || sent.state === this.told) return '';
    this.told = sent.state;
    const it = `"${saved}"을(를) 눌러 보낸 것`;
    const look = '목록이나 다시 연 화면에서 됐는지 확인합니다';
    if (sent.state === 'failed')
      return `주의: ${it}에 서버가 오류로 답했습니다${sent.status ? ` (${sent.status})` : ''}. 화면에 됐다고 나와도 되지 않았을 수 있습니다. ${look}. 안 됐으면 한 번만 다시 하고, 또 안 되면 stuck을 냅니다`;
    if (sent.state === 'waiting')
      return `${it}에 서버가 아직 답하지 않았습니다. 다시 누르지 말고 wait으로 기다리거나 ${look}`;
    if (this.bad())
      return `주의: ${it}에 서버가 전과 다르게 답했습니다. 화면에 됐다고 나와도 되지 않았을 수 있습니다. ${look}`;
    if (this.fresh().some((l) => DONE.test(l) || BAD.test(l))) return '';
    return `${it}을 서버가 오류 없이 받았습니다. 더 기다리지 않아도 됩니다. 화면에 안 됐다는 글이 없으면 된 것이니 다시 누르지 않습니다`;
  }

  /** 저장이 됐는지 확인하지 않고 끝내려 한다. 한 번은 확인하게 하고(more), 그래도 그냥 끝내면 막힌 것이다(stuck) */
  unsure(): { readonly more?: string; readonly stuck?: string } | null {
    if (this.saved === null || !this.bad()) return null;
    const why = `"${this.saved}"을(를) 눌러 보낸 것에 서버가 됐다고 답하지 않아`;
    if (this.held) return { stuck: `${why} 됐는지 알 수 없어요` };
    this.held = true;
    return {
      more: `${why} 아직 끝난 것이 아닙니다. 목록이나 다시 연 화면에서 됐는지 본 뒤에 끝냅니다. 안 됐으면 한 번만 다시 합니다`,
    };
  }

  private bad(): boolean {
    const { state } = this.sent;
    if (state === 'failed' || state === 'waiting') return true;
    return state === 'ok' && this.unlike(this.routine.result());
  }

  /** 전에 됐을 때와 답이 다르다 */
  private unlike(known: Proof | null): boolean {
    return !!known?.answer?.some((m) => !this.sent.marks.includes(m));
  }

  /** 누르기 바로 앞. 고칠 것이 있으면 모델에게 할 말 */
  async before(name: string): Promise<string | null> {
    if (this.view.tab.dialog) return null;
    const off = await this.check.before(name);
    if (off) return off;
    if (PageCheck.saves(name)) this.sent.begin();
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
    const save = act.kind === 'press' && PageCheck.saves(name);
    if (!save) this.sent.shut();
    this.saved = save ? name : null;
    this.told = 'none';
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
    const { answer } = known;
    const strange = () => this.fresh().some((l) => !known.seen.includes(PageProof.key(l)));
    for (let used = 0; ; used += POLL_MS) {
      if (this.view.tab.dialog) return '확인 창이 뜸';
      const now = this.fresh();
      const came = !answer || this.sent.state !== 'none';
      if (came && known.lines.every((l) => now.includes(l))) break;
      if (used >= LATE_MS) return came ? '결과 글이 나오지 않음' : '서버에 보낸 것이 없음';
      await this.wait(POLL_MS);
      await this.view.read();
    }
    const off = await this.refused(known);
    if (off) return off;
    if (strange()) return '처음 보는 글이 있음';
    const hold = answer && this.sent.state === 'ok' ? SURE_MS : HOLD_MS;
    for (let used = 0; used < hold; used += POLL_MS) {
      await this.wait(POLL_MS);
      await this.view.read();
      if (this.view.tab.dialog || strange()) return '결과 글 뒤에 다른 글이 나옴';
    }
    return this.refused(known);
  }

  /** 서버의 답이 됐다는 것이 아니다 */
  private async refused(known: Proof): Promise<string> {
    if (await this.answered()) await this.view.read();
    if (this.sent.state === 'failed') return '서버가 오류로 답함';
    if (this.sent.state === 'waiting') return '서버가 답하지 않음';
    return this.unlike(known) ? '서버의 답이 전과 다름' : '';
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
    const answer = this.sent.state === 'ok' ? { answer: this.sent.marks } : {};
    return { lines, seen: fresh.map(PageProof.key), ...answer };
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
