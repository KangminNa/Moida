import type { PageAct } from './page-answer';
import type { PageItem } from './page-shapes';
import type { PageSnap } from './page-snap';

// 이름으로 찾기 (docs/허브.md 8n-5장). 모델은 아직 보지 못한 것을 이름으로 적는다. 비슷한 이름은 찾지 않는다:
// 이름이 똑같은 것만 돌려주고, 하나가 아니면 누르지 않는 것은 page-reach.ts가 정한다

/** 누를 것 · 이 말이 든 줄 · 글을 쓰는 칸 · 고르는 목록 */
export type PageWant = 'press' | 'row' | 'field' | 'select';

/** 이보다 긴 것은 칸의 이름이 아니라 글이다 */
const LABEL_MAX = 40;
/** 필수 표시와 쌍점은 이름이 아니다 */
const MARKS = /^\s*\*\s*|\s*(\*|:|：|\(필수\))\s*$/g;

/** 이름도 글도 없는 것을 번호로 누르려 한다 */
export function blind(page: PageSnap | null, act: PageAct): boolean {
  if (act.kind !== 'press' || typeof act.at !== 'number') return false;
  const item = page?.items.get(act.at);
  return item?.kind === 'press' && !item.plain && !item.name && !item.text;
}

export function plainName(raw: string): string {
  let said = raw.replace(/\s+/g, ' ').trim();
  for (let was = ''; was !== said; ) {
    was = said;
    said = said.replace(MARKS, '').trim();
  }
  return said;
}

export function findNamed(page: PageSnap, name: string, want: PageWant): readonly PageItem[] {
  const said = plainName(name);
  if (!said) return [];
  const all = [...page.items.values()];
  if (want === 'press') return pressable(page, all, said, name);
  if (want === 'row') return rowOf(page, all, said);
  const fits = all.filter((item) =>
    want === 'select' ? item.kind === 'select' : ['text', 'rich', 'set'].includes(item.kind),
  );
  const own = fits.filter((item) => named(item, said));
  // 이름표를 칸에 잇지 않은 화면: 그 줄에서 칸의 바로 앞에 적힌 글
  return own.length > 0 ? own : fits.filter((item) => plainName(labelOf(page, item)) === said);
}

/** 칸의 바로 앞에 적힌 글. 없으면 빈 글자 */
export function labelOf(page: PageSnap, item: PageItem): string {
  const mark = new RegExp(`\\[${item.n}\\][가-힣 ]{1,8} ?"`);
  for (const line of page.lines) {
    const at = line.search(mark);
    if (at < 0) continue;
    const parts = line.slice(0, at).split('|');
    const last = (parts.at(-1)?.trim() ? parts.at(-1) : parts.at(-2)) ?? '';
    return last.length <= LABEL_MAX && !/\[\d+\]/.test(last) ? last.trim() : '';
  }
  return '';
}

/** 사람이 부르는 이름. 칸에 이름이 없으면 앞에 적힌 글 */
export function callName(page: PageSnap | null, item: PageItem): string {
  const own = item.taught || item.name || item.text;
  return own || (page && item.kind !== 'press' ? labelOf(page, item) : '');
}

/** 이 글을 품은 누를 것의 이름들. 위험한 이름인지 함께 본다 */
export function around(page: PageSnap | null, item: PageItem): readonly string[] {
  if (!page || item.n > 0) return [];
  const over = [...page.items.values()].filter((x) => page.covers(x.id, item.id));
  return over.filter((x) => x.button).flatMap((x) => [x.name, x.text].filter(Boolean));
}

/** 고르는 목록을 누르고 고를 것을 누르라고 적었다: 고르기다 */
export function asChoose(
  page: PageSnap | null,
  act: PageAct | undefined,
  next: PageAct | undefined,
): PageAct | null {
  if (!page || act?.kind !== 'press' || next?.kind !== 'press') return null;
  const text = next.at;
  if (typeof text !== 'string') return null;
  const found =
    typeof act.at === 'number' ? [page.items.get(act.at)] : findNamed(page, act.at, 'select');
  const item = found.length === 1 ? found[0] : undefined;
  const has = item?.kind === 'select' && item.options.includes(text.trim());
  return has ? { kind: 'choose', at: act.at, text } : null;
}

/** 말이 모두 든 누를 것. 없으면 말이 모두 든 줄에 하나뿐인 누를 것. "1월"은 "11월"이 아니다 */
function rowOf(page: PageSnap, all: readonly PageItem[], said: string): readonly PageItem[] {
  const words = said.split(' ');
  const has = (text: string) => words.every((w) => holds(text, w));
  const live = all.filter((i) => i.kind === 'press');
  const own = live.filter((i) => has(`${i.name} ${i.text}`));
  const inner = own.filter((a) => !own.some((b) => a !== b && page.covers(a.id, b.id)));
  if (inner.length > 0) return inner;
  return page.lines
    .filter((l) => has(l.replace(/\[\d+\]/g, ' ')))
    .flatMap((l) => live.filter((i) => l.includes(`[${i.n}]`)));
}

function holds(text: string, word: string): boolean {
  const digit = (c: string | undefined) => /\d/.test(c ?? '');
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    const cut = digit(word[0]) && digit(text[at - 1]);
    if (!cut && !(digit(word.at(-1)) && digit(text[at + word.length]))) return true;
  }
  return false;
}

/** 번호가 붙은 것과 번호 없는 글. 누를 수 있는 것이 있으면 제목처럼 글뿐인 것은 뺀다 */
function pressable(
  page: PageSnap,
  all: readonly PageItem[],
  said: string,
  name: string,
): readonly PageItem[] {
  const same = all.filter((item) => named(item, said));
  // 줄과 그 안의 단추가 같은 이름이면 안의 것
  const items = same.filter((a) => !same.some((b) => a !== b && page.covers(a.id, b.id)));
  const texts = page.named(name).filter((t) => !items.some((i) => page.covers(i.id, t.id)));
  const inside = texts.flatMap((t) => {
    const over = all.filter((x) => page.covers(x.id, t.id));
    // 칸에 쓴 글은 누를 것이 아니다
    if (over.some((x) => ['text', 'rich', 'set', 'select'].includes(x.kind))) return [];
    return [{ t, live: over.length > 0 }];
  });
  const live = [...items, ...inside.filter((x) => x.live).map((x) => x.t)];
  return live.length > 0 ? live : inside.map((x) => x.t);
}

function named(item: PageItem, said: string): boolean {
  return [item.name, item.taught, item.kind === 'press' ? item.text : ''].some(
    (n) => !!n && plainName(n) === said,
  );
}
