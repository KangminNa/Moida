import type { FlightRun } from '../desktop/flight-run';
import { FlightSheet } from '../desktop/flight-sheet';
import { LabelBook } from '../label-book';
import type { NotePlace } from '../note-book';
import type { Routine } from '../routine-book';
import { type PageAct, trailOf } from './page-answer';
import { findNamed, type PageWant, plainName } from './page-find';
import type { PageView } from './page-view';

// 페이지를 글로 보며 한 일의 자취를 배운 순서 · 정답지에 남긴다 (docs/허브.md 8n-2장). 화면을 보는 길과 같은 책이라
// 어느 길로 해냈든 다음에 두 길이 함께 쓴다. 보낸 글이 페이지에 뜬 것은 모델의 말이 아니라 페이지의 글로 확인한다

const WANTS: { readonly [K in PageAct['kind']]?: PageWant } = {
  press: 'press',
  fill: 'field',
  choose: 'select',
};

/** 이보다 짧은 글은 페이지의 다른 글과 겹친다 */
const SURE = 2;

export class PageTrail {
  private readonly filled: string[] = [];
  private readonly pressed: string[] = [];
  private sent: { readonly to: string; readonly text: string; seen: boolean } | null = null;
  /** 보내기 전에 페이지에 있던 같은 글의 수 */
  private were = 0;
  private hinted = false;
  private answered = false;

  constructor(
    private readonly run: FlightRun,
    private readonly view: PageView,
  ) {}

  /** 지금 자리에서 전에 해낸 차례. 이 모델에게 아직 알리지 않았을 때만 */
  lines(): string {
    return this.run.routine.page(this.place());
  }

  /** 모델이 붙인 이 일의 이름 */
  call(name: string): void {
    this.run.routine.call(name, this.place());
  }

  did(act: PageAct, name: string, sent: string | null): void {
    const { routine } = this.run;
    const place = this.place();
    if (sent !== null) {
      const to = this.pressed.findLast((p) => this.filled.some((f) => p.includes(f))) ?? '';
      this.were = this.count(sent);
      this.sent = { to, text: sent, seen: false };
      const at = act.kind === 'key' ? null : { x: 0, y: 0 };
      routine.did({ kind: 'send', at, to, text: sent }, name, place);
      return;
    }
    const did = trailOf(act, name);
    if (!did) return;
    if (did.kind === 'type' && did.text.trim().length >= SURE) this.filled.push(did.text.trim());
    const on = did.kind === 'press' ? did.on : name;
    if (did.kind === 'press') this.pressed.push(on);
    routine.did(did, on, place);
  }

  /** 적은 것이 아직 없고, 사람이 보여 준 차례에는 그 앞에 누르는 것이 있었다: 모델이 빠뜨린 것이라 앱이 누른다 */
  gap(act: PageAct | undefined, last: string | undefined): PageAct | null {
    const { page } = this.view;
    const want = act && WANTS[act.kind];
    if (!page || !want || !('at' in act) || typeof act.at !== 'string') return null;
    if (act.kind === 'press' && act.row) return null;
    if (findNamed(page, act.at, want).length > 0) return null;
    const at = this.run.routine
      .ahead(act.at, want !== 'press')
      .find((p) => p !== last && findNamed(page, p, 'press').length === 1);
    return at ? { kind: 'press', at } : null;
  }

  /** 막혔다고 끝내기 전에 한 번씩: 사람이 보여 준 차례에 답이 있으면 알려 준다 */
  hint(why: string | null): string | null {
    const { shown, known } = this.run.routine.trail(this.place());
    const sheets = shown ? [shown] : known;
    return this.answer(sheets, why ?? '') ?? this.next(sheets);
  }

  /** 정해 달라는 칸이 사람이 이미 정해 준 칸이다 */
  private answer(sheets: readonly Routine[], why: string): string | null {
    if (this.answered) return null;
    const lines = sheets.flatMap(({ taught, feature, steps }) =>
      steps.flatMap((s) => {
        const on = 'press' in s && !s.each && s.from ? plainName(s.from) : '';
        if (!taught || on.length < SURE || !why.includes(on) || !('press' in s)) return [];
        return [`- "${feature}"의 "${on}": "${s.press}"`];
      }),
    );
    if (lines.length === 0) return null;
    this.answered = true;
    return [
      '묻기 전에 봅니다. 사람이 직접 보여 주며 이렇게 정했습니다:',
      ...lines,
      '같은 일이면 짐작이 아니라 정해진 것이니 묻지 않습니다. 그 칸을 적지 않아도 저장을 누를 때 앱이 정해진 것을 고릅니다. 방금 답의 do는 아직 하지 않았습니다: 처음부터 저장까지 다시 적습니다. 다른 일이거나 그 밖에 정할 것이 남았으면 stuck을 다시 냅니다.',
    ].join('\n');
  }

  /** 그 차례를 밟고 있었고 다음 것이 화면에 있다 */
  private next(sheets: readonly Routine[]): string | null {
    const { page } = this.view;
    if (!page || this.hinted) return null;
    const lines = sheets.flatMap(({ taught, feature, steps }) => {
      const at = steps.findLastIndex((s) => 'press' in s && this.pressed.includes(s.press));
      const next = steps[at + 1];
      // 마지막 것은 저장이다
      if (!taught || at < 0 || at + 2 >= steps.length || !next || !('press' in next)) return [];
      if (next.from || next.each || findNamed(page, next.press, 'press').length !== 1) return [];
      const rest = FlightSheet.words(steps.slice(at + 1));
      return [`- "${feature}": 여기서 "${next.press}"을(를) 누릅니다. 남은 차례: ${rest}`];
    });
    if (lines.length === 0) return null;
    this.hinted = true;
    return [
      '멈추기 전에 사람이 보여 준 차례와 견줍니다.',
      ...lines,
      '할 일이 그 일의 이름과 같은 뜻이면 사람은 늘 이 차례로 합니다: 찾는 것이 없다고 멈추지 않습니다. 적힌 차례가 이 일에 필요한 전부라, 거기 없는 것(날짜 · 시각 · 대상)은 정하거나 묻지 않습니다. 같은 일이면 남은 차례를 이번 값으로 끝까지 적습니다. 다른 일이거나 정할 것을 몰라 멈추는 것이면 stuck을 그대로 다시 냅니다.',
    ].join('\n');
  }

  failed(act: PageAct): void {
    const did = trailOf(act, '');
    if (did) this.run.routine.missedAct(did, this.place());
  }

  /** 차례가 끝나고 페이지를 다시 읽었다 */
  turned(moved: boolean, code: string | null): void {
    this.run.routine.turned(moved, code);
    if (!this.sent) return;
    this.sent.seen ||= this.count(this.sent.text) > this.were;
    this.run.routine.delivered = this.sent;
  }

  /** 칸에 든 글(값="…")은 아직 보낸 글이 아니다 */
  private count(text: string): number {
    const said = text.trim().split('\n')[0]?.trim() ?? '';
    if (said.length < SURE) return 0;
    const page = this.view.lines.map((l) => l.replace(/ 값="[^"]*"/g, '')).join('\n');
    return page.split(said).length - 1;
  }

  /** 창이 있던 자리. 다른 사이트로 갔으면 그 사이트 (시크릿 창이면 배우지 않는다) */
  private place(): NotePlace | null {
    const { here } = this.run.notes;
    const site = LabelBook.site(this.view.page?.url ?? '');
    return !here || here.site === site ? here : { app: '', site };
  }
}
