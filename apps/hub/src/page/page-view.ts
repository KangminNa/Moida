import type { IconLabel } from '../label-book';
import type { AxNode } from './page-shapes';
import { PageNumbers, PageSnap } from './page-snap';
import type { PageTab } from './page-tab';
import { PageLost } from './page-wire';

// 지금 페이지와, 모델에게 보내는 글 (docs/허브.md 8n장). 처음에는 페이지 전체를, 그 뒤로는 바뀐 줄만 보낸다

/** 한 번에 보내는 글자 수. 넘는 뒤쪽은 find로 찾는다 */
const TEXT_MAX = 14_000;
const FOUND_MAX = 20;
/** 다시 읽는 사이 (ms) */
const EVERY_MS = 90;
/** 다른 페이지를 불러오는 동안 더 기다리는 시간 (ms) */
const LOAD_MS = 6000;

export class PageView {
  private snap: PageSnap | null = null;
  /** 모델이 마지막으로 받은 줄 */
  private told: readonly string[] = [];
  private readonly numbers = new PageNumbers();
  private moves = 0;
  /** 이 일을 하며 짐작한 아이콘 이름 (icon-guess.ts) */
  guesses: readonly IconLabel[] = [];

  constructor(
    public tab: PageTab,
    private readonly wait: (ms: number) => Promise<unknown>,
    private readonly now: () => number,
    /** 그 주소에서 사람이 알려 준 아이콘 이름 */
    private readonly labels: (url: string) => readonly IconLabel[] = () => [],
  ) {}

  get page(): PageSnap | null {
    return this.snap;
  }

  /** 새로 열린 탭으로 옮긴다 */
  async move(tab: PageTab): Promise<void> {
    await this.tab.close();
    this.tab = tab;
    this.moves = 0;
    this.fresh();
  }

  /** 멈춘 페이지를 읽는다: 잇달아 두 번 같을 때까지, 길어야 max. 확인 창이 떠 있으면 읽지 않는다 */
  async settled(max: number, signal: AbortSignal): Promise<void> {
    const from = this.now();
    let was: string | null = null;
    while (!this.tab.dialog) {
      signal.throwIfAborted();
      const ok = await this.read();
      const now = this.lines.join('\n');
      const used = this.now() - from;
      if (!ok && used > max + LOAD_MS) throw new PageLost('페이지를 읽지 못했어요');
      if (ok && (this.tab.loading ? used > max + LOAD_MS : now === was || used > max)) return;
      was = now;
      await this.wait(EVERY_MS);
    }
  }

  /** 지금 페이지. 다른 페이지로 가는 중이거나 확인 창이 떠서 못 읽었으면 false */
  async read(): Promise<boolean> {
    if (this.tab.dialog) return false;
    if (this.moves !== this.tab.moves) {
      this.moves = this.tab.moves;
      this.fresh();
    }
    const snap = await this.tab.peek(this.tab.snapshot()).catch(PageView.passing);
    if (!snap) return false;
    const ax = new Map<number, AxNode>();
    for (const doc of snap.documents)
      for (const node of (await this.tab.peek(this.tab.names(snap.strings[doc.frameId] ?? ''))) ??
        [])
        if (!node.ignored && node.backendDOMNodeId !== undefined)
          ax.set(node.backendDOMNodeId, node);
    if (this.tab.dialog) return false;
    const url = snap.strings[snap.documents[0]?.documentURL ?? -1] ?? '';
    this.snap = new PageSnap(snap, ax, this.numbers, [...this.labels(url), ...this.guesses]);
    return true;
  }

  get lines(): readonly string[] {
    return this.snap?.lines ?? [];
  }

  /** 모델에게 보낼 글. 앞에 보낸 것과 견줘 짧은 쪽으로 */
  show(): string {
    const { dialog } = this.tab;
    if (dialog)
      return `페이지가 확인 창을 띄웠습니다: "${dialog.message}". dialog로 답하기 전에는 다른 명령을 쓸 수 없습니다`;
    const was = new Set(this.told);
    const all = `페이지:\n${this.lines.join('\n')}`;
    const first = this.told.length === 0;
    const now = new Set(this.lines);
    const added = this.lines.filter((x) => !was.has(x)).map((x) => `+ ${x}`);
    const gone = this.told.filter((x) => !now.has(x)).map((x) => `- ${x}`);
    this.told = this.lines;
    if (!first && added.length + gone.length === 0) return '페이지는 그대로입니다';
    const diff = `바뀐 줄:\n${[...gone, ...added].join('\n')}`;
    const text = !first && diff.length * 2 < all.length ? diff : all;
    return text.length > TEXT_MAX
      ? `${text.slice(0, TEXT_MAX)}\n(여기서 잘렸습니다. 뒤는 find로 찾습니다)`
      : text;
  }

  find(text: string): string {
    const found = this.lines.filter((x) => x.includes(text)).slice(0, FOUND_MAX);
    return found.length > 0 ? found.join('\n') : '없습니다';
  }

  /** 페이지가 바뀌는 사이의 거절은 넘긴다. 연결이 끊긴 것은 아니다 */
  private static passing(error: unknown): null {
    if (error instanceof PageLost) throw error;
    return null;
  }

  /** 앞 페이지의 번호와 글은 더 쓰지 않는다 */
  private fresh(): void {
    this.numbers.clear();
    this.told = [];
  }
}
