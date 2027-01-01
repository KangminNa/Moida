import type { TalkContent } from '../claude-talk';
import { ClaudeEyes } from '../desktop/desk-eyes';
import { type Raw, readJson } from '../desktop/pilot-answer';
import type { IconLabel } from '../label-book';
import { LabelBook } from '../label-book';
import { shootIcon } from './icon-shot';
import type { PageView } from './page-view';

// 이름 없는 아이콘 알아보기 (docs/허브.md 8n-3장). 글로 읽은 페이지에는 그림뿐인 메뉴의 이름이 없다.
// 그것을 눌러야 할 때 아이콘만 작게 찍어 빠른 모델에게 이름을 묻는다. 사람이 알려 준 이름이 늘 먼저다

/** 떠 있는 모델 하나 (ClaudeTalk) */
export interface PageTalk {
  ask(content: TalkContent, signal: AbortSignal): Promise<string | null>;
  close(): void;
}

/** 이 컴퓨터의 claude로 띄우는 모델 하나 */
export interface PageMind {
  readonly model: string;
  open(): PageTalk;
}

const ICONS_MAX = 30;
/** 이름은 페이지를 읽은 글에 그대로 들어간다: 따옴표 · 줄바꿈이 없게 */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _./()-]{0,29}$/u;

export class IconGuess {
  /** 이미 보여 준 아이콘 (자취) */
  private readonly seen = new Set<string>();

  constructor(
    private readonly mind: PageMind | null,
    private readonly view: PageView,
  ) {}

  /** 처음 보는 아이콘들을 찍어 이름을 짐작한다. 새로 알게 된 것이 있으면 true */
  async look(signal: AbortSignal): Promise<boolean> {
    const { view, mind } = this;
    const { page } = view;
    if (!mind || !page || view.tab.dialog) return false;
    const fresh = page.icons().filter(({ item, mark }) => !item.name && !this.seen.has(mark.all));
    if (fresh.length === 0) return false;
    const shots: { n: number; label: IconLabel }[] = [];
    await view.tab.drawn(async () => {
      for (const { item, mark } of fresh) {
        if (this.seen.has(mark.all) || shots.length >= ICONS_MAX) continue;
        signal.throwIfAborted();
        this.seen.add(mark.all);
        const photo = await shootIcon(view.tab, item);
        if (!photo) continue;
        const at = new Date().toISOString();
        const site = LabelBook.site(page.url);
        shots.push({ n: item.n, label: { site, name: '', mark, photo, at, chatId: null } });
      }
    });
    if (shots.length === 0) return false;
    const content = shots.flatMap(({ n, label }) => [
      { type: 'text', text: `[${n}]` },
      ClaudeEyes.image(label.photo),
    ]);
    const guesses = IconGuess.names(await IconGuess.once(mind, content, signal)).flatMap((g) => {
      const shot = shots.find((s) => s.n === g.n);
      return shot ? [{ ...shot.label, name: g.name, guess: { sure: g.sure, menu: g.menu } }] : [];
    });
    view.guesses = [...view.guesses, ...guesses];
    return guesses.length > 0;
  }

  private static async once(
    mind: PageMind,
    content: TalkContent,
    signal: AbortSignal,
  ): Promise<string | null> {
    const talk = mind.open();
    try {
      return await talk.ask(content, signal);
    } finally {
      talk.close();
    }
  }

  private static names(answer: string | null) {
    const raw = readJson(answer ?? '');
    const list = Array.isArray(raw?.icons) ? raw.icons : [];
    return list.flatMap((one) => {
      const { n, name, sure, menu } = (one ?? {}) as Raw;
      if (typeof n !== 'number' || typeof name !== 'string' || !NAME.test(name.trim())) return [];
      return [{ n, name: name.trim(), sure: sure === true, menu: menu === true }];
    });
  }
}
