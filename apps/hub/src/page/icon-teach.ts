import { HandError, type VerbContext } from '../hands';
import { type IconLabel, type IconMark, LabelBook } from '../label-book';
import type { ChromeLink } from './chrome-link';
import { IconMarks } from './icon-marks';
import { shootIcon } from './icon-shot';
import { openWire } from './open-wire';
import { PagePick } from './page-pick';
import type { PageItem } from './page-shapes';
import { PageTab } from './page-tab';
import { PageView } from './page-view';

// 사람이 알려 준 아이콘을 이름으로 저장한다 (docs/허브.md 8n-2장). 아이콘마다 작게 찍어 Moda에게만 보이고,
// Moda가 사람이 준 사진과 같은 것을 골라 이름을 붙인다. 사진은 서버의 기록에 가지 않는다

type Args = Readonly<Record<string, unknown>>;

interface Shown {
  readonly item: PageItem;
  readonly mark: IconMark;
  readonly photo: string;
}

export interface IconPhoto {
  readonly icon: number;
  readonly photo: string;
}

const SHOWN_MAX = 40;
const READ_MS = 3000;
const KEPT = 20;
/** 이름은 페이지를 읽은 글에 그대로 들어간다: 따옴표 · 줄바꿈이 없게 */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,29}$/u;
const TELL = '무엇을 저장했는지 답에 한 줄로 알린다. 다음부터 pc_do가 이 이름으로 누른다';

const wrong = (message: string) => new HandError('ambiguous', message);

export class IconTeach {
  private book: LabelBook | null = null;
  private looked: {
    readonly site: string;
    readonly icons: readonly Shown[];
    /** 찍지 않은 것까지 모두 */
    readonly marks: readonly IconMark[];
  } | null = null;
  private readonly photos = new Map<string, readonly IconPhoto[]>();

  constructor(
    private readonly link: ChromeLink,
    private readonly wait: (ms: number) => Promise<unknown> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  /** 서버에 붙을 때마다 그 서버 · 기기의 책 */
  use(book: LabelBook): void {
    this.book = book;
    this.looked = null;
  }

  /** 그 주소에서 알려 준 이름들 (PageWay) */
  labels(url: string): readonly IconLabel[] {
    return this.book?.of(LabelBook.site(url)) ?? [];
  }

  /** 일을 해내며 알아낸 이름 (icon-guess.ts) */
  guessed(label: IconLabel): void {
    this.book?.guess(label);
  }

  /** 그 스크립트가 찍은 아이콘들. 한 번 읽으면 비운다 */
  taken(scriptId: string): readonly IconPhoto[] {
    const photos = this.photos.get(scriptId) ?? [];
    this.photos.delete(scriptId);
    return photos;
  }

  /** site.teach { site, step, icon, name }. check는 그 주소에 손대도 되는지 본다 */
  async teach(args: Args, ctx: VerbContext, check: (url: string) => void): Promise<object> {
    const raw = typeof args.site === 'string' ? args.site.trim() : '';
    const site = LabelBook.site(/^https?:\/\//.test(raw) ? raw : `https://${raw}`);
    if (!site) throw wrong('site에 주소를 적어요');
    check(`https://${site}/`);
    if (args.step === 'look') return this.look(site, ctx, check);
    if (args.step === 'save') return this.save(site, args, ctx);
    throw wrong('step은 look · save 중 하나예요');
  }

  private async look(
    site: string,
    ctx: VerbContext,
    check: (url: string) => void,
  ): Promise<object> {
    const wire = await openWire(this.link, ctx.signal);
    const tab = await PagePick.shown(wire, (url) => LabelBook.site(url) === site);
    if (!tab)
      throw new HandError(
        'not_found',
        `${site}이 보이는 탭이 하나여야 해요. pc_do로 그 탭을 앞에 연 뒤에 다시`,
      );
    try {
      check(await tab.url());
      const view = new PageView(tab, this.wait, Date.now, (url) => this.labels(url));
      await view.settled(READ_MS, ctx.signal);
      if (tab.dialog) throw new HandError('stale_target', '페이지에 확인 창이 떠 있어요');
      const all = view.page?.icons() ?? [];
      // 이름이 없는 것부터
      const order = [...all].sort((a, b) => Number(!!a.item.name) - Number(!!b.item.name));
      const icons: Shown[] = [];
      for (const { item, mark } of order) {
        if (icons.length >= SHOWN_MAX) break;
        ctx.signal.throwIfAborted();
        const photo = await shootIcon(tab, item);
        if (photo) icons.push({ item, mark, photo });
      }
      this.looked = { site, icons, marks: all.map(({ mark }) => mark) };
      this.keep(
        ctx.scriptId,
        icons.map(({ item, photo }) => ({ icon: item.n, photo })),
      );
      return {
        site,
        icons: icons.map(({ item }) => ({ icon: item.n, ...IconTeach.said(item) })),
        hidden: all.length - icons.length,
        next: '사람이 알려 준 것과 같은 아이콘의 번호를 골라 step: save, icon, name. 같은 것이 없거나 확실하지 않으면 저장하지 않고 사람에게 묻는다. hidden은 화면 밖이라 찍지 않은 수',
      };
    } finally {
      await tab.close();
    }
  }

  private save(site: string, args: Args, ctx: VerbContext): object {
    const { book, looked } = this;
    if (!book || looked?.site !== site) throw wrong('step: look부터 해요');
    const one = looked.icons.find(({ item }) => item.n === args.icon);
    if (!one) throw wrong(`없는 번호예요: ${String(args.icon).slice(0, 20)}`);
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (!NAME.test(name)) throw wrong('name은 글자 · 숫자 · 공백 30자까지예요');
    const marks = looked.marks.map((mark, i) => [i, mark] as const);
    const same = IconMarks.find(one.mark, marks).length;
    // 여럿이 똑같으면 어느 것인지 가릴 수 없다
    if (same !== 1)
      throw wrong(`똑같은 아이콘이 ${same}개라 이름을 붙일 수 없어요. 옆의 글로 알려 달라고 해요`);
    const at = new Date().toISOString();
    book.learn({ site, name, mark: one.mark, photo: one.photo, at, chatId: ctx.chat ?? null });
    return { site, saved: name, next: TELL };
  }

  private keep(scriptId: string, photos: readonly IconPhoto[]): void {
    this.photos.set(scriptId, photos);
    const [oldest] = this.photos.keys();
    if (this.photos.size > KEPT && oldest !== undefined) this.photos.delete(oldest);
  }

  private static said({ name, taught }: PageItem): object {
    if (taught) return { taught };
    return name ? { name: name.slice(0, 40) } : {};
  }
}
