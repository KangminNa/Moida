import { HandError } from '../hands';
import { findNamed, type PageWant } from './page-find';
import type { PageItem } from './page-shapes';
import type { PageSnap } from './page-snap';
import type { PageView } from './page-view';

// 이름으로 적은 것이 나타날 때까지 기다리기 (docs/허브.md 8n-5장). 이름이 똑같은 것이 딱 하나일 때만 돌려준다.
// 앞의 누르기 뒤 페이지가 그대로면 앞 화면에 있던 같은 이름을 누르지 않는다: 새 화면이 늦게 뜨는 중일 수 있다

/** 다시 읽는 사이 (ms) */
const EVERY_MS = 90;
/** 페이지가 이만큼 잇달아 그대로면 나오지 않는 것: 차례의 첫 동작 · 이어서 하는 동작 (읽는 시간까지 0.5초 · 1.5초쯤) */
const SOON = 3;
const QUIET = 9;
/** 계속 바뀌는 페이지에서 기다리는 횟수 · 다른 페이지를 불러오는 동안 */
const TRIES = 30;
const LOADS = 60;

/** 누르기 전의 페이지 */
export interface Before {
  readonly text: string;
  readonly page: PageSnap | null;
}

const WORDS = { press: '누를 것', row: '줄', field: '칸', select: '고르는 목록' } as const;

export class PageReach {
  /** 앞의 누르기 바로 전의 페이지 */
  private was: Before | null = null;
  /** 모델이 방금 본 페이지에서 하는 첫 동작인가 */
  private first = true;

  constructor(
    private readonly view: PageView,
    private readonly wait: (ms: number) => Promise<unknown>,
    private readonly signal: AbortSignal,
  ) {}

  /** 모델의 새 답: 지금 페이지를 보고 냈다 */
  begin(): void {
    this.first = true;
    this.was = null;
  }

  /** 지금 모습. 동작을 한 뒤 did에 넘긴다 */
  look(): Before {
    return { text: this.text(), page: this.view.page };
  }

  /** 동작 하나를 했다. was는 그 바로 전의 모습 (페이지를 바꾸지 않는 동작이면 null) */
  did(was: Before | null): void {
    this.first = false;
    if (was) this.was = was;
  }

  /** 이름이 똑같은 것 하나. ready는 고를 것이 채워졌는지처럼 더 볼 것 */
  async find(
    name: string,
    want: PageWant,
    ready: (item: PageItem) => boolean = () => true,
    /** 같은 이름이 여럿일 때 고를 종류 */
    as = '',
  ): Promise<PageItem> {
    const { tab } = this.view;
    let still = 0;
    /** 기다려서 나온 것은 움직이는 중일 수 있어 두 번 같을 때 누른다 */
    let seen: number | null = null;
    for (let turn = 0; ; turn++) {
      const found = tab.loading ? [] : this.found(name, want, as);
      const [one] = found;
      const old = !!one && this.old(one);
      if (one && found.length === 1 && !old && ready(one)) {
        if (turn === 0 || seen === one.id) return one;
        seen = one.id;
      } else seen = null;
      const quiet = seen === null && still >= (this.first ? SOON : QUIET);
      if (tab.loading ? turn >= LOADS : quiet || turn >= TRIES)
        throw PageReach.missing(name, want, found, old);
      const text = this.text();
      await this.wait(EVERY_MS);
      this.signal.throwIfAborted();
      if (tab.dialog)
        throw new HandError('stale_target', '페이지가 확인 창을 띄웠습니다. 글을 보고 답합니다');
      const read = await this.view.read();
      still = read !== false && this.text() === text ? still + 1 : 0;
    }
  }

  /** 그 글이 페이지에 나올 때까지. 이어서 하는 동작에서만 기다린다 */
  async shown(text: string): Promise<void> {
    if (this.first) return;
    for (let still = 0; still < QUIET; ) {
      if (this.view.tab.dialog || this.view.lines.some((l) => l.includes(text))) return;
      const was = this.text();
      await this.wait(EVERY_MS);
      this.signal.throwIfAborted();
      await this.view.read();
      still = this.text() === was ? still + 1 : 0;
    }
  }

  private found(name: string, want: PageWant, as: string): readonly PageItem[] {
    const { page } = this.view;
    return page ? soleOf(page, findNamed(page, name, want), this.was?.page ?? null, as) : [];
  }

  private old(item: PageItem): boolean {
    return !!this.was && this.was.text === this.text() && !!this.was.page?.where(item.id);
  }

  private text(): string {
    return this.view.lines.join('\n');
  }

  private static missing(
    name: string,
    want: PageWant,
    found: readonly PageItem[],
    old: boolean,
  ): HandError {
    if (found.length > 1) {
      const at = found.flatMap((item) => (item.n > 0 ? [`[${item.n}]`] : [])).join(' · ');
      return new HandError(
        'ambiguous',
        `이름이 "${name}"인 ${WORDS[want]}이(가) ${found.length}곳입니다${at && `: ${at}`}. 맞는 것을 번호로 정합니다`,
      );
    }
    if (old)
      return new HandError(
        'stale_target',
        `앞의 동작 뒤 페이지가 그대로라 "${name}"에는 손대지 않았습니다`,
      );
    const [one] = found;
    if (one && want === 'select')
      return new HandError('not_found', `"${name}"에는 그런 고를 것이 없습니다: ${some(one)}`);
    return new HandError('not_found', `이름이 "${name}"인 ${WORDS[want]}이(가) 없습니다`);
  }
}

/** 같은 이름이 여럿일 때 하나로 (8r-2장): 적어 준 종류의 것, 앞의 누르기 뒤에 새로 나온 것(방금 연 메뉴나 창),
 *  모두 같은 곳으로 가는 링크면 처음 것. 그래도 여럿이면 그대로 돌려준다 */
export function soleOf(
  page: PageSnap,
  found: readonly PageItem[],
  was: PageSnap | null,
  as = '',
): readonly PageItem[] {
  if (found.length < 2) return found;
  const kind = found.filter((i) => i.word === as);
  if (kind.length === 1) return kind;
  const fresh = was ? found.filter((i) => !was.where(i.id)) : [];
  if (fresh.length === 1) return fresh;
  const to = found.map((i) => goesTo(page, i));
  return to[0] && to.every((t) => t === to[0]) ? found.slice(0, 1) : found;
}

/** 링크가 가는 곳. 누르면 무엇이 되는지 모르면 빈 글자 */
export function goesTo(page: PageSnap, item: PageItem): string {
  const { href = '', download = false } = page.trait(item) ?? {};
  return !href || download || /^(#|javascript:)/i.test(href) ? '' : `${item.url} ${href}`;
}

const some = (item: PageItem) => item.options.slice(0, 20).join(' · ');
