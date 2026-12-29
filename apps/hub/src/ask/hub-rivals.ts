import type { PushCaller, PushReply } from '@moida/transcript';
import type { AfterScreen } from '../shot/page-shots';
import type { JobPress } from './job-press';

// 같은 일을 맡은 후보 견주기 (docs/허브.md 5t장): 서버의 chat_rivals에 이 컴퓨터만 아는 것(바뀐 줄 수 · 고친 뒤의 화면)을 더해 보인다.
// 고르기(pick_rival)는 화면에서 사람이 누른 것만 보낸다. 앱 안의 Moda에게는 이 길을 주지 않는다

export interface RivalEngine {
  readonly engine: string;
  readonly label: string;
  readonly models: readonly { readonly value: string; readonly label: string }[] | null;
  /** 남은 구독: 기간마다 쓴 비율 */
  readonly left: readonly { readonly window: string; readonly percent: number | null }[];
}

export interface EnginesView {
  /** 아직 모르면 null */
  readonly items: readonly RivalEngine[] | null;
  /** 맡길 수 없는 까닭 */
  readonly why: string | null;
}

export interface RivalChange {
  readonly files: number;
  readonly plus: number;
  readonly minus: number;
}

export interface RivalItem {
  /** 아직 시작하지 않았으면 null */
  readonly task_id: string | null;
  readonly name: string;
  readonly status: string;
  readonly text: string;
  readonly error: string | null;
  /** 후보가 적은 테스트 결과 */
  readonly tests: string | null;
  readonly seconds: number | null;
  readonly tokens: number;
  readonly copy: string | null;
  readonly branch: string | null;
  readonly merge: string | null;
  readonly note: string | null;
  /** 앱이 돌린 테스트 */
  readonly check: { readonly state: string } | null;
  readonly change: RivalChange | null;
  readonly screen: AfterScreen | null;
}

export interface RivalsTurn {
  readonly turn: number;
  readonly version: number;
  readonly open: boolean;
  readonly decided: boolean;
  readonly picked: string | null;
  readonly items: readonly RivalItem[];
}

export interface RivalsView {
  readonly chatId: string | null;
  /** 아직 받지 못했거나 후보를 맡긴 회차가 아니면 null */
  readonly turn: RivalsTurn | null;
  readonly busy: boolean;
  readonly error: string | null;
}

/** 이 컴퓨터에서 보는 것 */
export interface RivalSight {
  /** 그 사본에서 바뀐 양. 볼 수 없으면 null */
  changed(copy: string): Promise<RivalChange | null>;
  after(taskId: string): AfterScreen | null;
}

type Pick = Extract<JobPress, { do: 'pick' }>;
type Seen = { change: RivalChange | null; readonly screen: AfterScreen | null };

export class HubRivals {
  private static readonly EVERY_MS = 4_000;
  private static readonly OPEN: readonly string[] = ['queued', 'running', 'waiting'];
  private static readonly MERGING: readonly string[] = ['waiting', 'checking', 'closing'];
  private static readonly NONE: RivalsView = { chatId: null, turn: null, busy: false, error: null };

  private now: RivalsView = HubRivals.NONE;
  private shown = '';
  /** 도는 고리의 번호. 바뀌면 앞 고리는 멈춘다 */
  private round = 0;
  /** 읽기의 번호. 늦게 온 옛 답이 새것을 덮지 않게 */
  private reads = 0;
  private visible = true;
  /** 끝난 후보에서 본 것. 끝난 뒤에는 바뀌지 않고, 고르면 폴더가 사라진다 */
  private readonly seen = new Map<string, Seen>();

  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly sight: RivalSight,
    private readonly tell: {
      engines(view: EnginesView): void;
      rivals(view: RivalsView): void;
    },
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  /** 새 작업에 고를 수 있는 엔진과 남은 구독 */
  async engines(): Promise<void> {
    if (!this.loggedIn()) return;
    try {
      const reply = await this.caller.call('chat_rivals', {});
      if ('refused' in reply) {
        this.tell.engines({ items: null, why: HubRivals.why(reply.refused) });
        return;
      }
      const items = Array.isArray(reply.value.engines) ? reply.value.engines : [];
      this.tell.engines({ items: items as RivalEngine[], why: null });
    } catch {
      this.tell.engines({ items: null, why: '서버에 닿지 않아요. 잠시 뒤 다시 눌러 주세요' });
    }
  }

  /** 이 작업의 후보를 본다. null이면 그만 본다 */
  look(chatId: string | null): void {
    if (this.now.chatId !== chatId) {
      this.seen.clear();
      this.show({ ...HubRivals.NONE, chatId });
    }
    this.again();
  }

  /** 창이 보이는가 */
  watch(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.again();
  }

  /** 비교 탭에서 고른 것. 보내는 동안 다시 누른 것은 버린다 */
  async pick({ chatId, turn, version, taskId }: Pick): Promise<void> {
    if (this.now.busy || this.now.chatId !== chatId || !this.loggedIn()) return;
    this.reads += 1;
    this.show({ ...this.now, busy: true, error: null });
    const chosen = taskId === null ? { none: true } : { task_id: taskId };
    let error: string | null = null;
    try {
      const reply = await this.caller.call('pick_rival', {
        chat_id: chatId,
        turn,
        version,
        ...chosen,
      });
      if ('refused' in reply) error = HubRivals.why(reply.refused);
    } catch {
      error = '서버에 닿지 않아요. 골랐는지 확인한 뒤 다시 눌러 주세요';
    }
    if (this.now.chatId !== chatId) return; // 그사이 다른 작업을 열었다
    await this.read(chatId);
    if (this.now.chatId !== chatId) return;
    // 다른 곳에서 먼저 골랐거나 답만 못 받은 것이면 고른 결과가 보인다
    this.show({ ...this.now, busy: false, error: this.now.turn?.decided ? null : error });
    this.again();
  }

  /** 로그아웃 */
  clear(): void {
    this.reads += 1;
    this.look(null);
  }

  private again(): void {
    this.round += 1;
    const { chatId } = this.now;
    if (chatId !== null && this.visible && this.loggedIn()) void this.follow(this.round, chatId);
  }

  /** 다 골라 합칠 때까지 */
  private async follow(round: number, chatId: string): Promise<void> {
    while (this.round === round) {
      await this.read(chatId);
      if (HubRivals.settled(this.now.turn)) return;
      await this.sleep(HubRivals.EVERY_MS);
    }
  }

  /** 읽지 못하면 앞의 것을 둔다: 연결이 끊긴 것은 상태판(HubWorks)이 알린다 */
  private async read(chatId: string): Promise<void> {
    const mine = ++this.reads;
    let reply: PushReply;
    try {
      reply = await this.caller.call('chat_rivals', { chat_id: chatId });
    } catch {
      return;
    }
    if (mine !== this.reads || this.now.chatId !== chatId) return;
    if ('refused' in reply) {
      this.show({ ...this.now, error: HubRivals.why(reply.refused) });
      return;
    }
    const got = reply.value.rivals as RivalsTurn | null;
    const items = await Promise.all((got?.items ?? []).map((i) => this.sighted(i)));
    if (mine === this.reads && this.now.chatId === chatId)
      this.show({ ...this.now, turn: got && { ...got, items }, error: null });
  }

  private async sighted(item: RivalItem): Promise<RivalItem> {
    const { task_id: id, copy, status } = item;
    if (id === null || status !== 'done') return { ...item, change: null, screen: null };
    const seen = this.seen.get(id) ?? { change: null, screen: this.sight.after(id) };
    if (copy !== null) seen.change ??= await this.sight.changed(copy);
    this.seen.set(id, seen);
    return { ...item, ...seen };
  }

  /** 사진이 실려 크므로 바뀐 때만 화면에 보낸다 */
  private show(view: RivalsView): void {
    this.now = view;
    const text = JSON.stringify(view);
    if (text === this.shown) return;
    this.shown = text;
    this.tell.rivals(view);
  }

  private static settled(turn: RivalsTurn | null): boolean {
    if (turn === null) return false;
    const moving = turn.items.some(
      (i) => HubRivals.OPEN.includes(i.status) || HubRivals.MERGING.includes(i.merge ?? ''),
    );
    return (turn.decided || !turn.open) && !moving;
  }

  private static why(refused: { message: string; [key: string]: unknown }): string {
    if (refused.scope === 'tool') return '서버를 새 버전으로 올리면 쓸 수 있어요';
    if (refused.code === 'version_conflict') return '그사이 바뀌었어요. 다시 보고 골라 주세요';
    return refused.message || '하지 못했어요';
  }
}
