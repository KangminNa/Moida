import { FlightRoutine } from '../desktop/flight-routine';
import type { Routine, RoutineStep } from '../routine-book';
import { nearest } from '../teach/teach-join';
import type { PageAct } from './page-answer';
import { callName, findNamed } from './page-find';
import type { PageItem } from './page-shapes';
import type { PageTab } from './page-tab';
import type { PageView } from './page-view';

// 저장을 누르기 바로 앞의 확인 (docs/허브.md 8n-7장). 여러 동작을 한 번에 하면 모델은 저장한 뒤의 화면만 본다:
// 쓴 값이 지워졌거나 잘렸거나, 고를 것을 빠뜨린 채 저장해도 "저장했습니다"만 보인다. 앱이 먼저 보고 모델에게 고치게 한다.
// 사람에게 묻지 않는다. 같은 것은 한 번만 알리고, 그래도 누르면 누른다

/** 저장을 뜻하지만 순서(flight-routine.ts)에서는 멈추지 않는 이름 */
const SAVES = /보관|상신|확인/;
/** 이보다 짧은 것은 할 일의 다른 글과 겹친다 */
const SURE = 2;
const NAME_MAX = 40;
const VALUE = `function () {
  if (this.tagName === 'SELECT') return this.options[this.selectedIndex]?.text ?? '';
  return 'value' in this ? String(this.value) : this.innerText;
}`;

/** 이 칸이 든 양식에서 꼭 채워야 하는데 빈 칸의 이름. 브라우저가 띄우는 "이 입력란을 작성하세요"는 페이지의 글에 없다 */
const EMPTY = `function () {
  const all = (this.closest('form, dialog, [role=dialog]') || document).querySelectorAll('input, select, textarea, [aria-required=true]');
  const out = [];
  for (const el of all) {
    if (el.disabled || el.readOnly || !el.checkVisibility()) continue;
    const asks = el.required || el.getAttribute('aria-required') === 'true';
    const empty = el.validity ? el.validity.valueMissing || !el.value : !el.innerText.trim();
    if (!asks || !empty) continue;
    const label = el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.name || '';
    out.push(label.trim().split('\\n')[0].slice(0, 40));
  }
  return JSON.stringify([...new Set(out)].slice(0, 8));
}`;

interface Field {
  readonly id: number;
  readonly frame: string;
  readonly name: string;
  readonly text: string;
}

export class PageCheck {
  private fields: Field[] = [];
  /** 이번 저장에 알린 칸 · 지난 저장 뒤에 값을 넣은 칸. 한 번에 여럿을 시킨 일은 저장마다 다시 본다 */
  private readonly told = new Set<string>();
  private readonly touched = new Set<number>();
  /** 누른 뒤에 값이 바뀐 칸이 있다: 앱이 스스로 끝내지 않는다 */
  odd = false;

  constructor(
    private readonly view: PageView,
    private readonly routine: FlightRoutine,
    private readonly goal: string,
  ) {}

  saves(name: string): boolean {
    return SAVES.test(name) || FlightRoutine.commit(name) || this.routine.ends(name);
  }

  /** 칸에 쓰거나 목록에서 골랐다 */
  put(item: PageItem, name: string, text: string): void {
    this.fields = this.fields.filter((f) => f.id !== item.id);
    this.fields.push({ id: item.id, frame: item.frame, name, text: text.trim() });
    this.touched.add(item.id);
  }

  /** 누른 뒤의 페이지. 눌러서 다른 값이 된 칸은 일부러 바꾼 것이다 (달력에서 고른 날, 고른 사람).
   *  저장한 뒤에 비워진 칸은 이미 저장된 것이다 */
  async pressed(save: boolean): Promise<void> {
    if (this.fields.length === 0) return;
    const kept: Field[] = [];
    for (const f of this.fields) {
      const now = await this.value(f);
      const changed = now !== null && !PageCheck.same(f.text, now);
      if (changed && save) continue;
      if (changed && (now !== '' || this.shows(f.text))) this.odd = true;
      else kept.push(f);
    }
    this.fields = kept;
  }

  /** 저장을 누르기 앞. 고칠 것이 있으면 모델에게 할 말 (첫 줄은 기록에 남으니 값을 적지 않는다) */
  async before(save: string): Promise<string | null> {
    if (!this.saves(save)) return null;
    const off = await this.moved();
    const names = new Set(off.map((o) => o.name));
    const rest = [
      ...(await this.unlike()),
      ...(await this.skipped(save)),
      ...(await this.swapped()),
      ...(await this.empty()),
    ].filter((o) => {
      // 누르려는 것이 바로 그 칸이다: 이름에 "확인"이 든 체크 칸
      const fresh = o.name !== save && !names.has(o.name) && !this.told.has(o.name);
      names.add(o.name);
      return fresh;
    });
    for (const o of rest) this.told.add(o.name);
    const all = [...off, ...rest];
    if (all.length === 0) {
      this.told.clear();
      this.touched.clear();
      return null;
    }
    const list = all.map((o) => `"${o.name}"`).join(' · ');
    const why = all.map((o) => `- ${o.say}`).join('\n');
    return `${list} 칸을 확인해야 해서 "${save}"은(는) 아직 누르지 않았습니다\n${why}\n할 일과 다르면 고친 뒤, 맞으면 그대로 "${save}"을(를) 누릅니다`;
  }

  /** 누르려는 것과 이름이 비슷한 것이 옆에 있고, 할 일의 말은 그쪽이다: 배운 차례를 다른 일에 그대로 쓴 것일 수 있다 */
  twin(name: string): string | null {
    const mine = PageCheck.parts(name);
    if (this.told.has(name) || !this.view.page) return null;
    for (const item of this.view.page.items.values()) {
      // 낱말의 반은 같아야 한다: "연장 근무" 메뉴와 "연장 신청서 쓰기"는 비슷한 둘이 아니다
      const other = item.kind === 'press' ? PageCheck.parts(item.name || item.text) : [];
      const more = other.filter((w) => !mine.includes(w));
      const less = mine.filter((w) => !other.includes(w));
      const both = other.length - more.length;
      if (less.length === 0 || both * 2 < Math.max(mine.length, other.length)) continue;
      if (!more.some((w) => this.said(w)) || less.some((w) => this.said(w))) continue;
      this.told.add(name);
      const on = item.name || item.text;
      return `"${name}" 옆에 "${on}"이(가) 있어 아직 누르지 않았습니다. 할 일에 맞는 것을 누릅니다. "${name}"이(가) 맞으면 그대로 다시 누릅니다`;
    }
    return null;
  }

  /** 짧은 이름의 낱말들. 긴 것은 줄의 글이다 */
  private static parts(name: string): string[] {
    return name.length > NAME_MAX ? [] : (name.match(/[\p{L}\p{N}]{2,}/gu) ?? []);
  }

  /** 쓴 값이 지금은 다르다 */
  private async moved(): Promise<{ name: string; say: string }[]> {
    const off: { name: string; say: string }[] = [];
    for (const f of [...this.fields]) {
      const now = await this.value(f);
      if (now === null || PageCheck.same(f.text, now)) continue;
      this.odd = true;
      // 다시 쓰지 않고 누르면 그 값이 맞는 것이다
      this.fields = this.fields.filter((x) => x !== f);
      off.push({ name: f.name, say: `"${f.name}"에 "${f.text}"을(를) 썼는데 지금은 "${now}"` });
    }
    return off;
  }

  /** 전에 이 일을 할 때는 쓰거나 골랐는데 이번에는 하지 않은 칸 */
  private async skipped(save: string): Promise<{ name: string; say: string }[]> {
    const off: { name: string; say: string }[] = [];
    for (const { name, choose } of this.routine.skipped(save)) {
      const item = this.view.page && findNamed(this.view.page, name, choose ? 'select' : 'field');
      const one = item?.length === 1 ? item[0] : null;
      const now = one && !one.secret ? await this.value(one) : null;
      if (now === null) continue;
      // 처음 값이 이번 할 일의 값이다: 고른 것과 같다
      if (this.said(now)) this.routine.agree(name);
      else {
        const did = choose ? '골랐는데 이번에는 고르지' : '썼는데 이번에는 쓰지';
        off.push({ name, say: `전에는 "${name}"도 ${did} 않았습니다. 지금은 "${now}"` });
      }
    }
    return off;
  }

  /** 할 일에 적힌 것이 고를 것에 있는데 다른 것이 골라져 있다. 할 일이 여럿을 말하면 지금 것이 그 가운데
   *  하나여도 알린다: 둘째 일의 것일 수 있다. 이 화면에 쓴 것이 있을 때만: 목록 화면의 거르개가 아니다 */
  private async unlike(): Promise<{ name: string; say: string }[]> {
    const { page } = this.view;
    if (!page || this.fields.length === 0) return [];
    const off: { name: string; say: string }[] = [];
    for (const item of page.items.values()) {
      if (item.kind !== 'select' || item.secret) continue;
      const said = item.options.filter((o) => this.said(o));
      if (said.length === 0) continue;
      const now = await this.value(item);
      // "팀 회의"가 골라져 있으면 "회의"는 다른 것이 아니다
      const want = said.filter((o) => now !== null && !now.includes(o.trim()));
      const put = this.touched.has(item.id);
      // 모델이 고른 것은 배운 대로 따라 골랐을 때만 본다: 다른 것을 골랐으면 까닭이 있다
      if (now === null || want.length === 0 || (put && !this.habit(item, now))) continue;
      const name = callName(page, item) || '목록';
      const list = want.map((w) => `"${w}"`).join(' · ');
      off.push({
        name,
        say: put
          ? `할 일에 ${list}이(가) 있는데 "${name}"에서 "${now}"을(를) 골랐습니다. 차례에 적힌 것보다 할 일에 적힌 말이 먼저입니다`
          : `할 일에 ${list}이(가) 있는데 "${name}"은(는) 고르지 않아 지금 "${now}"`,
      });
    }
    return off;
  }

  /** 사람이 늘 같게 고르기로 한 칸을 비워 둔 채 저장하려 한다: 사람이 정한 것이라 앱이 고른다 (원칙 3).
   *  같은 양식까지 같은 길로 왔고, 할 일에 그 목록의 다른 것이 없을 때만 */
  async due(act: PageAct | undefined): Promise<PageAct | null> {
    const { page } = this.view;
    if (act?.kind !== 'press') return null;
    const on = typeof act.at === 'string' ? null : page?.items.get(act.at);
    const save = typeof act.at === 'string' ? act.at : on?.taught || on?.name || on?.text;
    const sheet = this.sheet();
    const end = sheet?.steps.at(-1);
    if (!page || !sheet || !end || !('press' in end) || end.press !== save) return null;
    const did = new Set(this.routine.trail().steps.map((s) => ('press' in s ? s.press : '')));
    const way = (s: RoutineStep) => !('press' in s) || !!s.from || !!s.each || did.has(s.press);
    if (!sheet.steps.slice(0, -1).every(way)) return null;
    for (const s of sheet.steps) {
      if (!('press' in s) || !s.from || s.each) continue;
      const [item, two] = findNamed(page, s.from, 'select');
      if (!item || two || item.secret || this.touched.has(item.id)) continue;
      if (!item.options.includes(s.press) || item.options.some((o) => this.said(o))) continue;
      if ((await this.value(item)) !== s.press)
        return { kind: 'choose', at: s.from, text: s.press };
    }
    return null;
  }

  /** 그 칸에서 늘 고르기로 배운 것이고, 할 일에는 없는 말이다 */
  private habit(item: PageItem, now: string): boolean {
    if (this.said(now)) return false;
    const { page } = this.view;
    return !!this.sheet()?.steps.some(
      (s) =>
        'press' in s &&
        !!s.from &&
        s.press === now &&
        !!page &&
        findNamed(page, s.from, 'select').includes(item),
    );
  }

  /** 지금 하는 일을 사람이 보여 준 차례. 모델이 이름을 잘못 붙였거나 안 붙였어도 한 것이 그 차례면 그 일이다 */
  private sheet(): Routine | null {
    const { shown, known, steps } = this.routine.trail();
    const one = shown ?? nearest(known, steps);
    return one?.taught ? one : null;
  }

  /** 사람이 보여 준 차례에서 늘 같게 고르던 것을, 할 일에 그런 말이 없는데 모델이 다른 것으로 골랐다 */
  private async swapped(): Promise<{ name: string; say: string }[]> {
    const { page } = this.view;
    const sheet = this.sheet();
    if (!page || !sheet) return [];
    const off: { name: string; say: string }[] = [];
    for (const s of sheet.steps) {
      if (!('press' in s) || !s.from || s.each) continue;
      const [item, two] = findNamed(page, s.from, 'select');
      if (!item || two || !this.touched.has(item.id)) continue;
      const now = await this.value(item);
      if (now === null || now === s.press || this.said(now)) continue;
      const say = `"${s.from}"은(는) 사람이 "${sheet.feature}"을(를) 직접 보여 줄 때 "${s.press}"(으)로 골랐는데 "${now}"(으)로 골랐습니다. 그때도 같은 일이었으니 이 일이면 늘 그렇다는 까닭으로는 바꾸지 않습니다. 이번에만 다른 점이 할 일에 적혀 있지 않으면 "${s.press}"(으)로 되돌립니다`;
      off.push({ name: s.from, say });
    }
    return off;
  }

  /** 쓰던 양식에 꼭 채워야 하는데 빈 칸이 있다 */
  private async empty(): Promise<{ name: string; say: string }[]> {
    const last = this.fields.at(-1);
    if (!last) return [];
    const got = await this.view.tab.call(last.id, last.frame, EMPTY, []).catch(() => null);
    const names = typeof got === 'string' ? (JSON.parse(got) as string[]) : [];
    return names.map((n) => ({
      name: n || '이름 없는 칸',
      say: `"${n || '이름 없는 칸'}"은(는) 꼭 채워야 하는 칸인데 비어 있습니다. 할 일에서 알 수 없는 값이면 지어내지 말고 stuck에 적습니다`,
    }));
  }

  private said(text: string): boolean {
    return text.trim().length >= SURE && this.goal.includes(text.trim());
  }

  /** 칸이 아닌 자리에 그 글이 보인다 (고른 사람이 아래에 붙는 칸) */
  private shows(text: string): boolean {
    return this.view.lines.some((l) => l.replace(/ 값="[^"]*"/g, '').includes(text));
  }

  /** 지금 값. 페이지가 다시 그려져 그 칸이 없으면 null */
  private value(at: Pick<Field, 'id' | 'frame'>): Promise<string | null> {
    return PageCheck.value(this.view.tab, at);
  }

  static async value(tab: PageTab, { id, frame }: Pick<Field, 'id' | 'frame'>) {
    const got = await tab.call(id, frame, VALUE, []).catch(() => null);
    return typeof got === 'string' ? got.trim() : null;
  }

  /** 쉼표 · 하이픈 · 단위가 붙은 것은 같은 값이다. 수는 자리까지 같아야 한다 (1000과 10000) */
  static same(text: string, now: string): boolean {
    const digits = (t: string) => t.replace(/\.0+(?!\d)/, '').replace(/\D/g, '');
    if (/\d/.test(text) && !/\p{L}/u.test(text)) return digits(now) === digits(text);
    const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    return text === '' ? now === '' : plain(now).includes(plain(text));
  }

  /** 이 동작으로 값이 들어간다 */
  static puts(act: PageAct): act is Extract<PageAct, { kind: 'fill' | 'choose' }> {
    return act.kind === 'fill' || act.kind === 'choose';
  }
}
