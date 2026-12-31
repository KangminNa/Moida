import { createHash } from 'node:crypto';
import type { BookFile } from './book-file';

/** 아이콘을 다시 찾는 자취 (page/icon-marks.ts). 요소의 값은 두지 않고 지문만 둔다. 없는 것은 '' */
export interface IconMark {
  readonly tag: string;
  readonly all: string;
  readonly id: string;
  readonly link: string;
  readonly art: string;
  readonly cls: string;
  readonly place: string;
}

/** 사람이 알려 준 아이콘 하나 */
export interface IconLabel {
  /** 사이트의 호스트 (www. 없이) */
  readonly site: string;
  readonly name: string;
  readonly mark: IconMark;
  /** 그 아이콘만 찍은 작은 사진 (JPEG base64). 찍지 못했으면 '' */
  readonly photo: string;
  readonly at: string;
  /** 알려 준 대화. 그 대화에 카드로 보인다 */
  readonly chatId: string | null;
  /** 빠른 모델이 그림을 보고 알아낸 이름 (page/icon-guess.ts). 없으면 사람이 알려 준 것 */
  readonly guess?: Guess;
}

export interface Guess {
  /** 다른 것과 헷갈리지 않는 그림 */
  readonly sure: boolean;
  /** 다른 화면을 여는 메뉴로 보인다 */
  readonly menu: boolean;
  /** 사람이 누르기 전에 맞다고 했다 */
  readonly yes?: boolean;
}

/** 넘으면 오래된 것부터 버린다 */
const LABELS_MAX = 200;

// 알려 준 아이콘 이름 (2026-12-31, docs/허브.md 8n-2장). 배운 순서처럼 이 컴퓨터에만 두고 서버로 보내지 않는다
export class LabelBook {
  /** 바뀌면 앱 화면에 알린다 */
  changed: () => void = () => {};

  constructor(private readonly file: BookFile<IconLabel>) {}

  get list(): readonly IconLabel[] {
    return this.file.list;
  }

  of(site: string): readonly IconLabel[] {
    return this.list.filter((l) => l.site === site);
  }

  /** 같은 아이콘이나 같은 이름을 다시 알려 주면 바꾼다 */
  learn(label: IconLabel): void {
    const rest = this.list.filter(
      (l) => l.site !== label.site || (l.name !== label.name && l.mark.all !== label.mark.all),
    );
    this.put([label, ...rest]);
  }

  /** 알아낸 이름. 사람이 알려 준 것은 덮지 않는다 */
  guess(label: IconLabel): void {
    const same = this.of(label.site).filter(
      (l) => l.name === label.name || l.mark.all === label.mark.all,
    );
    const known = same.some((l) => !l.guess || l.guess.yes || !label.guess?.yes);
    if (!known) this.learn(label);
  }

  forget(id: string): void {
    this.put(this.list.filter((l) => LabelBook.id(l) !== id));
  }

  static id(l: Pick<IconLabel, 'site' | 'name'>): string {
    const key = JSON.stringify([l.site, l.name]);
    return createHash('sha256').update(key).digest('hex').slice(0, 16);
  }

  static site(url: string): string {
    return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
  }

  private put(list: readonly IconLabel[]): void {
    this.file.put('local', list.slice(0, LABELS_MAX));
    this.changed();
  }
}
