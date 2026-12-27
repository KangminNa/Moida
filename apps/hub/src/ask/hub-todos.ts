import type { PushCaller } from '@moida/transcript';
import type { TodoPress } from './todo-press';

// "Moda 일" 탭 맨 위의 할 일 카드 (3b, docs/허브.md 8q장): Moda가 새 쪽지에서 찾은, 이 컴퓨터에서 할 일.
// 서버에는 이 앱의 로그인으로만 닿는 도구(todo_cards · todo_start · todo_act)로 묻고, 시작 · 안 함 · 끝냄은 화면에서 사람이 누른 것만 보낸다.
// 앱 안의 Moda에게는 이 길을 주지 않는다. 탭이 보이는 동안만 묻는다

export type TodoStage = 'ready' | 'doing' | 'check';

export interface TodoItem {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly detail: string;
  readonly notes: readonly string[];
  /** 누구의 어떤 글에서 나왔나 */
  readonly sources: readonly string[];
  readonly places: readonly string[];
  readonly folder: string | null;
  /** 저장소의 사본에서 할까. null이면 모른다 (폴더를 모르거나, 멈췄거나, 권한이 없다) */
  readonly copy: boolean | null;
  readonly stage: TodoStage;
  /** 시작한 대화 */
  readonly chatId: string | null;
}

export interface TodosView {
  readonly items: readonly TodoItem[];
  /** 누른 것을 보내는 중인 카드 */
  readonly busy: string | null;
  /** 방금 안 함으로 둔 카드 (되돌리기) */
  readonly dropped: Pick<TodoItem, 'id' | 'version' | 'title'> | null;
  readonly error: string | null;
}

/** 이 폴더의 일을 사본에서 할 수 있나 (Workspaces.canCopy) */
type CanCopy = (folder: string) => Promise<boolean | null>;

export class HubTodos {
  private static readonly EVERY_MS = 10_000;
  private static readonly STAGES: readonly string[] = ['ready', 'doing', 'check'];
  private static readonly EMPTY: TodosView = { items: [], busy: null, dropped: null, error: null };

  private now: TodosView = HubTodos.EMPTY;
  /** 도는 고리의 번호. 바뀌면 앞 고리는 멈춘다 */
  private round = 0;
  /** 읽기의 번호. 늦게 온 옛 목록이 새것을 덮지 않게 */
  private reads = 0;
  private open = false;

  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly canCopy: CanCopy,
    private readonly changed: (view: TodosView) => void,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  /** 탭이 보이는가 */
  watch(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    this.round += 1;
    if (open && this.loggedIn()) void this.follow(this.round);
  }

  /** 카드에서 누른 것 하나. 보내는 동안 다시 누른 것은 버린다 */
  async press(press: TodoPress): Promise<void> {
    if (this.now.busy !== null || !this.loggedIn()) return;
    const item = this.now.items.find((i) => i.id === press.id);
    const was = this.now;
    this.show({ busy: press.id, error: null, dropped: null });
    const { version, error } = await this.send(press, item);
    if (this.now.busy !== press.id) return; // 그사이 로그아웃했다
    const dropped =
      press.do === 'drop' && version !== null && item
        ? { id: item.id, version, title: item.title }
        : press.do === 'reopen' && error
          ? was.dropped
          : null;
    await this.read();
    this.show({ busy: null, error, dropped });
  }

  /** 로그아웃: 비우고 멈춘다 */
  clear(): void {
    this.round += 1;
    this.reads += 1;
    this.open = false;
    this.show(HubTodos.EMPTY);
  }

  private show(part: Partial<TodosView>): void {
    this.now = { ...this.now, ...part };
    this.changed(this.now);
  }

  private async send(
    press: TodoPress,
    item: TodoItem | undefined,
  ): Promise<{ version: number | null; error: string | null }> {
    const at = { card_id: press.id, version: press.version };
    const fail = (error: string) => ({ version: null, error });
    try {
      let reply: Awaited<ReturnType<PushCaller['call']>>;
      if (press.do === 'start') {
        const folder = press.folder ?? item?.folder ?? null;
        const copy = folder === null ? false : await this.canCopy(folder);
        // 저장소인지 모르고 시작하면 원본을 바로 고치게 될 수 있다
        if (copy === null)
          return fail('볼 수 없는 폴더예요. 멈춤을 풀었는지, 파일 쓰기 권한이 있는지 봐 주세요');
        const place = folder === null ? {} : { folder, copy };
        reply = await this.caller.call('todo_start', { ...at, ...place });
      } else reply = await this.caller.call('todo_act', { ...at, action: press.do });
      if ('refused' in reply) return fail(reply.refused.message || '하지 못했어요');
      return { version: Number(reply.value.version) || null, error: null };
    } catch {
      return fail('서버에 닿지 않아요. 잠시 뒤 다시 눌러 주세요');
    }
  }

  private async follow(round: number): Promise<void> {
    while (this.round === round) {
      await this.read();
      await this.sleep(HubTodos.EVERY_MS);
    }
  }

  /** 읽지 못하면 앞의 목록을 둔다: 연결이 끊긴 것은 상태판(HubWorks)이 알리고, 이 도구가 없는 옛 서버면 보일 것이 없다 */
  private async read(): Promise<void> {
    const mine = ++this.reads;
    try {
      const reply = await this.caller.call('todo_cards', {});
      if ('refused' in reply) return;
      const rows = Array.isArray(reply.value.cards) ? reply.value.cards : [];
      const items = await Promise.all(rows.flatMap((r) => HubTodos.item(r) ?? []).map(this.placed));
      if (mine === this.reads) this.show({ items });
    } catch {
      // 다음에 다시 읽는다
    }
  }

  private readonly placed = async (item: TodoItem): Promise<TodoItem> =>
    item.folder !== null && item.stage === 'ready'
      ? { ...item, copy: await this.canCopy(item.folder) }
      : item;

  private static item(row: Record<string, unknown>): TodoItem | null {
    const { card_id: id, version, stage, folder, chat_id: chatId } = row;
    if (typeof id !== 'string' || typeof version !== 'number') return null;
    if (!HubTodos.STAGES.includes(String(stage))) return null;
    const list = (of: unknown) => (Array.isArray(of) ? of : []) as Record<string, unknown>[];
    return {
      id,
      version,
      title: String(row.title ?? ''),
      detail: String(row.detail ?? ''),
      notes: list(row.notes).map(String),
      sources: list(row.sources).map((s) => `${s.who} · ${s.title}`),
      places: list(row.places).map((p) => (p.line ? `${p.path}:${p.line}` : String(p.path))),
      folder: typeof folder === 'string' ? folder : null,
      copy: null,
      stage: stage as TodoStage,
      chatId: typeof chatId === 'string' ? chatId : null,
    };
  }
}
