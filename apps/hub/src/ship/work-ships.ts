import type { WorkItem } from '../ask/hub-works';
import type { LiveLine } from '../ask/live-line';
import type { CodeChange } from '../code/code-repo';
import type { CodeShipState } from '../code/code-ship';
import type { AppPulls, PullSight } from './app-pulls';
import { type ShipGit, ShipRun, type ShipStep, type ShipWish } from './ship-run';
import { type Said, type ShipAct, ShipWords } from './ship-words';

/** 앱의 브랜치 칸이 그리는 것 */
export interface ShipView {
  readonly chatId: string;
  readonly at: Pick<CodeShipState, 'branch' | 'ahead' | 'pushed' | 'repo' | 'base'> | null;
  /** 아직 커밋하지 않은 파일 */
  readonly files: readonly CodeChange[];
  /** 볼 수 없는 까닭 */
  readonly why: string | null;
  /** Moda가 채운 것. n이 바뀌면 화면의 칸을 다시 채운다 */
  readonly draft: ShipDraft | null;
  /** 말로 시켜 둔 것: 차례가 끝나면 여기까지 한다 */
  readonly plan: ShipAct | null;
  readonly busy: boolean;
  readonly steps: readonly ShipStep[];
  readonly error: string | null;
  /** GitHub에서 PR을 마저 여는 주소 */
  readonly open: string | null;
  readonly pull: PullSight | null;
}

export interface ShipDraft {
  readonly n: number;
  readonly title: string;
  readonly body: string;
  readonly except: readonly string[];
  readonly follow: boolean;
}

/** Moda가 도구로 청한 것 (PcShipTool) */
export interface ShipPlea {
  /** 어디까지. null이면 이어 고치기만 바꾼다 */
  readonly act: ShipAct | null;
  readonly title: string;
  readonly body: string;
  readonly except: readonly string[];
  readonly follow: boolean | null;
}

export type PleaAnswer =
  /** 이 차례가 끝나면 앱이 한다 */
  | { readonly will: ShipAct; readonly follow: boolean | null }
  /** 사람이 시킨 말이 없어 칸만 채웠다 */
  | { readonly will: null; readonly follow: boolean | null }
  | { readonly refused: string };

export interface ShipNeeds {
  readonly git: ShipGit;
  readonly pulls: AppPulls;
  /** 앱이 이미 받아 둔 작업. 없으면 null */
  readonly seen: (chatId: string) => WorkItem | null;
  /** 서버에 물은 지금의 작업. 닿지 않으면 null */
  readonly work: (chatId: string) => Promise<WorkItem | null>;
  /** 차례가 다 끝날 때까지 기다린다 (검토까지). 그만두면 null */
  readonly settled: (chatId: string) => Promise<WorkItem | null>;
  readonly show: (view: ShipView) => void;
  /** 시계 (테스트가 바꿔 끼운다) */
  readonly now?: () => number;
}

interface Book {
  view: ShipView;
  said: (Said & { readonly at: number }) | null;
  wish: ShipWish | null;
  waiting: boolean;
  pullAt: number;
}

// 작업마다의 커밋 · 올리기 · PR (2026-12-29, docs/허브.md 5d-4장). 버튼은 사람이 누르고, 말로 시키면 Moda의 도구(pc_ship)가 청한다.
// 청한 것은 이 앱에서 사람이 방금 한 말에서 앱이 직접 읽힐 때만 하고(ShipWords), 아니면 칸만 채운다.
// Moda가 일하는 동안에는 하지 않는다: 말로 시킨 것도 차례가 다 끝난 뒤에
export class WorkShips {
  private static readonly PULL_MS = 30_000;
  /** 사람의 말이 살아 있는 때. 다른 데로 옮겨 끝난 차례의 말이 남지 않게 */
  private static readonly SAID_MS = 6 * 3_600_000;
  private static readonly HOLD: readonly string[] = ['working', 'approval'];
  private readonly books = new Map<string, Book>();
  private readonly tasks = new Map<string, string>();
  private at: string | null = null;
  private drafts = 0;
  private visible = true;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly needs: ShipNeeds) {}

  /** 화면이 이 작업의 브랜치 칸을 보고 있다 */
  async look(chatId: string): Promise<void> {
    this.at = chatId;
    const book = this.book(chatId);
    if (!book.view.busy) await this.read(chatId, book);
    if (this.at !== chatId) return;
    this.needs.show(book.view);
    this.arm();
  }

  /** 버튼. 도는 것이 있으면 버린다 */
  async go(chatId: string, wish: ShipWish): Promise<void> {
    const book = this.book(chatId);
    if (book.view.busy) return;
    this.put(chatId, { busy: true, steps: [], error: null, open: null });
    const end = await this.run(chatId, wish);
    book.pullAt = end.pull ? this.clock() : book.pullAt;
    const { error, open } = end;
    // 다 했으면 채워 둔 것도 끝이다
    const kept = error === null && open === null ? { draft: null } : {};
    this.put(chatId, { error, open, ...kept, ...(end.pull ? { pull: end.pull } : {}) });
    await this.read(chatId, book);
    this.put(chatId, { busy: false });
    this.arm();
  }

  /** 열린 PR의 CI 이어 고치기 */
  async follow(chatId: string, on: boolean): Promise<string | null> {
    const { pull } = this.book(chatId).view;
    if (!pull) return '아직 연 PR이 없어요';
    const got = await this.needs.pulls.follow(pull.id, chatId, on);
    const error = 'refused' in got ? got.refused.message : null;
    const next = 'pull' in got && got.pull ? { ...got.pull, base: pull.base } : pull;
    this.put(chatId, { pull: next, error });
    return error;
  }

  /** 사람이 이 앱에서 말했다. redirect면 하던 것을 멈추고 새로 시킨 것이다 */
  said(chatId: string, text: string, redirect: boolean): void {
    const book = this.book(chatId);
    const now = ShipWords.read(text);
    const before = redirect ? null : this.lately(book);
    if (redirect || (now.stop && now.act === null)) this.hold(chatId, book, null);
    let { act } = now;
    if (!now.stop && before?.act && !ShipWords.covers(act, before.act)) act = before.act;
    const follow = now.follow || before?.follow === true;
    book.said = { act, stop: now.stop, follow, at: this.clock() };
  }

  /** 러너의 live 줄: 어느 일이 어느 작업인지 알고, 차례가 끝나면 말로 시킨 것을 한다 */
  heard({ taskId, chatId, state }: LiveLine): void {
    if (!chatId) return;
    this.tasks.set(taskId, chatId);
    const book = this.books.get(chatId);
    if (state === 'done' && book?.said && !book.waiting) void this.settle(chatId, book);
  }

  /** Moda가 청했다 */
  async plea(taskId: string, plea: ShipPlea): Promise<PleaAnswer> {
    const chatId = this.tasks.get(taskId);
    const item = chatId ? await this.needs.work(chatId) : null;
    if (!chatId || !item) return { refused: '이 일의 작업을 찾지 못했어요. 잠시 뒤 다시 불러요' };
    if (!item.place) return { refused: '폴더 없이 하는 일이라 커밋할 것이 없어요' };
    if (item.rivals) return { refused: '후보로 하는 일이에요. 사람이 고른 뒤에 앱에서 커밋해요' };
    const book = this.book(chatId);
    const said = this.lately(book);
    // 끄는 것은 언제나, 켜는 것은 사람이 말했을 때만
    const follow = plea.follow === true && !said?.follow ? null : plea.follow;
    if (plea.act === null) return this.turn(chatId, book, follow);
    try {
      const { files } = await ShipRun.spot(this.needs.git, WorkShips.dir(item));
      const lost = plea.except.filter((e) => !files.some((f) => ShipRun.covers(e, f.path)));
      if (lost.length > 0)
        return { refused: `except에 바뀐 파일이 아닌 것이 있어요: ${lost.join(', ')}` };
    } catch (error) {
      return { refused: ShipRun.why(error) };
    }
    const { title, body, except } = plea;
    this.fill(chatId, book, { title, body, except, ...(follow === null ? {} : { follow }) });
    if (!ShipWords.covers(said?.act ?? null, plea.act)) return { will: null, follow };
    this.hold(chatId, book, { act: plea.act, files: null, except, title, body, follow });
    return { will: plea.act, follow };
  }

  /** 창이 보이는가 */
  watch(visible: boolean): void {
    this.visible = visible;
    this.arm();
  }

  /** 로그아웃 */
  clear(): void {
    this.at = null;
    this.books.clear();
    this.tasks.clear();
    this.arm();
  }

  private async run(chatId: string, wish: ShipWish) {
    const none = { open: null, pull: null };
    const item = await this.needs.work(chatId);
    if (!item) return { ...none, error: '서버에 닿지 않아요. 잠시 뒤 다시 눌러 주세요' };
    if (WorkShips.HOLD.includes(item.state))
      return { ...none, error: 'Moda가 일하는 중이에요. 끝난 뒤에 눌러 주세요' };
    if (!item.place) return { ...none, error: '폴더 없이 하는 일이에요' };
    const { git, pulls } = this.needs;
    const show = (steps: readonly ShipStep[]) => this.put(chatId, { steps });
    return new ShipRun(git, pulls, WorkShips.dir(item), show).go(chatId, wish);
  }

  /** 차례가 끝나기를 기다렸다가 말로 시킨 것을 한다. 도구를 부르지 않았으면 그 말은 거기까지다 */
  private async settle(chatId: string, book: Book): Promise<void> {
    book.waiting = true;
    const item = await this.needs.settled(chatId);
    book.waiting = false;
    const { wish } = book;
    this.hold(chatId, book, null);
    book.said = null;
    if (!wish || !item || this.books.get(chatId) !== book) return;
    if (item.state === 'done') return this.go(chatId, wish);
    this.put(chatId, { error: '일이 다 끝나지 않아 커밋하지 않았어요. 보고 눌러 주세요' });
  }

  private async turn(chatId: string, book: Book, follow: boolean | null): Promise<PleaAnswer> {
    if (follow === null) return { will: null, follow };
    this.fill(chatId, book, { follow });
    const { pull } = book.view;
    const error = pull?.status === 'open' ? await this.follow(chatId, follow) : null;
    return error ? { refused: error } : { will: null, follow };
  }

  private async read(chatId: string, book: Book): Promise<void> {
    const item = this.needs.seen(chatId) ?? (await this.needs.work(chatId));
    if (!item?.place) return;
    let why: string | null = null;
    try {
      const { files, state } = await ShipRun.spot(this.needs.git, WorkShips.dir(item));
      const { branch, ahead, pushed, repo, base } = state;
      this.put(chatId, { files, at: { branch, ahead, pushed, repo, base } });
    } catch (error) {
      why = ShipRun.why(error);
    }
    this.put(chatId, { why });
    await this.readPull(chatId, book);
  }

  /** 올린 브랜치의 PR. 읽지 못하면 앞의 것을 둔다 */
  private async readPull(chatId: string, book: Book): Promise<void> {
    const { at } = book.view;
    if (!at?.branch || !at.pushed || at.repo?.host.toLowerCase() !== 'github.com') return;
    if (this.clock() - book.pullAt < WorkShips.PULL_MS) return;
    book.pullAt = this.clock();
    const got = await this.needs.pulls.look(at.repo.name, at.branch);
    if ('pull' in got) this.put(chatId, { pull: got.pull });
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const { at: chatId } = this;
    const book = chatId ? this.books.get(chatId) : null;
    if (!chatId || !book || !this.visible || book.view.pull?.status !== 'open') return;
    this.timer = setTimeout(() => {
      void this.readPull(chatId, book).then(() => this.arm());
    }, WorkShips.PULL_MS);
    this.timer.unref();
  }

  private fill(chatId: string, book: Book, part: Partial<Omit<ShipDraft, 'n'>>): void {
    const before = book.view.draft ?? { title: '', body: '', except: [], follow: false };
    this.drafts += 1;
    this.put(chatId, { draft: { ...before, ...part, n: this.drafts } });
  }

  private hold(chatId: string, book: Book, wish: ShipWish | null): void {
    book.wish = wish;
    this.put(chatId, { plan: wish?.act ?? null });
  }

  private lately({ said }: Book): Said | null {
    return said && this.clock() - said.at < WorkShips.SAID_MS ? said : null;
  }

  private book(chatId: string): Book {
    const found = this.books.get(chatId);
    if (found) return found;
    const none = { at: null, files: [], why: null, draft: null, busy: false, steps: [] };
    const view = { chatId, ...none, plan: null, error: null, open: null, pull: null };
    const book = { view, said: null, wish: null, waiting: false, pullAt: Number.NEGATIVE_INFINITY };
    this.books.set(chatId, book);
    return book;
  }

  /** 바뀐 때만, 화면이 보고 있는 작업만 알린다 */
  private put(chatId: string, part: Partial<ShipView>): void {
    const book = this.books.get(chatId);
    if (!book) return;
    const next = { ...book.view, ...part };
    const same = JSON.stringify(next) === JSON.stringify(book.view);
    book.view = next;
    if (this.at === chatId && !same) this.needs.show(next);
  }

  private clock(): number {
    return (this.needs.now ?? Date.now)();
  }

  private static dir({ place }: WorkItem): string {
    return place?.copy ?? place?.dir ?? '';
  }
}
