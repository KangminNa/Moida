import type { PushCaller } from '@moida/transcript';
import type { JobKind } from './job-press';
import type { LiveLine } from './live-line';

// 작업 목록 (docs/허브.md 5d-2 · 8d장): 이 컴퓨터를 향한 대화와 이 앱 · 쓰던 도구에서 맡긴 대화를 서버의 상태판으로 본다.
// 창이 보이는 동안만 묻는다. 지금 하는 일 한 줄은 이 컴퓨터의 Moda가 알리는 live 줄에서 바로

export type WorkFrom = 'app' | 'claude_code' | 'codex' | 'web';
export type WorkState = 'working' | 'approval' | 'asking' | 'done' | 'failed';

export interface WorkItem {
  readonly chatId: string;
  readonly title: string;
  readonly from: WorkFrom;
  readonly state: WorkState;
  /** 사람에게 물은 것 */
  readonly ask: string | null;
  /** 나눈 일의 진행 */
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly doing: string;
  readonly kind: JobKind;
  /** 일하는 원본 폴더 · 사본 · 브랜치. 폴더 없이 하는 일이면 null */
  readonly place: WorkPlace | null;
  /** 마지막 말을 후보 여럿에게 맡겼다 (비교 탭) */
  readonly rivals: boolean;
  /** 앞의 일이 화면을 쓰는 동안 기다린다 */
  readonly queued: boolean;
  readonly at: string;
}

export interface WorkPlace {
  readonly dir: string;
  readonly copy: string | null;
  readonly branch: string | null;
}

export interface WorksView {
  readonly items: readonly WorkItem[];
  /** 아직 한 번도 받지 못했으면 false */
  readonly loaded: boolean;
  readonly error: string | null;
}

interface BoardRow {
  chat_id?: unknown;
  title?: unknown;
  state?: unknown;
  ask?: unknown;
  asked_from?: unknown;
  progress?: { done?: unknown; total?: unknown } | null;
  updated_at?: unknown;
  kind?: unknown;
  rivals?: unknown;
  place?: { dir?: unknown; copy?: unknown; branch?: unknown } | null;
}

/** 대화 하나의 상태판과 다음 커서 */
interface Seen {
  readonly item: WorkItem | null;
  readonly cursor: number | null;
}

export class HubWorks {
  private static readonly WAIT_SECONDS = 10;
  private static readonly RETRY_MS = 5_000;
  private static readonly FROM: readonly string[] = ['app', 'claude_code', 'codex'];
  private static readonly STATES: Readonly<Record<string, WorkState>> = {
    asking: 'asking',
    waiting_approval: 'approval',
    done: 'done',
    failed: 'failed',
  };

  private items: readonly WorkItem[] = [];
  private loaded = false;
  private error: string | null = null;
  private readonly doing = new Map<string, string>();
  /** 이 컴퓨터의 Moda가 시작한 대화 */
  private readonly begun = new Set<string>();
  /** 도는 고리의 번호. 바뀌면 앞 고리는 멈춘다 */
  private round = 0;
  private open = false;

  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly changed: (view: WorksView) => void,
    /** 화면 차례를 기다리는 대화 */
    private readonly inLine: () => readonly string[] = () => [],
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  view(): WorksView {
    const line = this.inLine();
    const items = this.items.map((i) => ({
      ...i,
      doing: this.doing.get(i.chatId) ?? '',
      queued: i.state === 'working' && (line.includes(i.chatId) || !this.begun.has(i.chatId)),
    }));
    return { items, loaded: this.loaded, error: this.error };
  }

  /** 작업 하나를 지금 물어본다. 닿지 않으면 null */
  async one(chatId: string): Promise<WorkItem | null> {
    return (await this.ask(chatId, null).catch(() => null))?.item ?? null;
  }

  /** 도는 차례(검토까지)가 끝날 때까지 기다린다. 로그아웃했거나 서버가 거절하면 null */
  async settled(chatId: string): Promise<WorkItem | null> {
    let after: number | null = null;
    while (this.loggedIn()) {
      const got: Seen | null | undefined = await this.ask(chatId, after).catch(() => undefined);
      if (got === null) return null;
      if (got && got.item?.state !== 'working' && got.item?.state !== 'approval') return got.item;
      after = got?.cursor ?? null;
      // 커서가 있으면 서버가 새 소식까지 붙들어 준다
      if (after === null) await this.sleep(HubWorks.RETRY_MS);
    }
    return null;
  }

  /** 탭이 보이는가 */
  watch(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    this.round += 1;
    if (open && this.loggedIn()) void this.follow(this.round);
  }

  heard(line: LiveLine): void {
    if (!line.chatId) return;
    if (line.state === 'done') this.begun.delete(line.chatId);
    else this.begun.add(line.chatId);
    if (line.state === 'work') this.doing.set(line.chatId, line.doing);
    else this.doing.delete(line.chatId);
    if (this.open) this.changed(this.view());
  }

  /** 대화 하나의 도는 일을 멈춘다 */
  async stop(chatId: string): Promise<void> {
    this.error = null;
    try {
      const reply = await this.caller.call('stop_agent', { chat_id: chatId });
      if ('refused' in reply) this.error = reply.refused.message || '멈추지 못했어요';
      else await this.read(null, 0);
    } catch {
      this.error = '서버에 닿지 않아 멈추지 못했어요';
    }
    this.changed(this.view());
  }

  /** 로그아웃: 비우고 멈춘다 */
  clear(): void {
    this.round += 1;
    this.open = false;
    this.items = [];
    this.loaded = false;
    this.error = null;
    this.doing.clear();
    this.begun.clear();
    this.changed(this.view());
  }

  private async follow(round: number): Promise<void> {
    let cursor: number | null = null;
    while (this.round === round) {
      try {
        const next = await this.read(cursor, cursor === null ? 0 : HubWorks.WAIT_SECONDS, round);
        if (this.round !== round) return;
        cursor = next;
        this.error = null;
      } catch {
        if (this.round !== round) return;
        this.error = '서버에 닿지 않아요. 잠시 뒤 다시 볼게요';
      }
      this.changed(this.view());
      // 커서를 받지 못했으면(거절 · 끊김) 쉬었다가 다시
      if (cursor === null || this.error) await this.sleep(HubWorks.RETRY_MS);
    }
  }

  /** 대화 하나의 상태판. 서버가 거절하면 null */
  private async ask(chatId: string, after: number | null): Promise<Seen | null> {
    const reply = await this.caller.call('agent_updates', {
      chat_id: chatId,
      ...(after === null ? {} : { after }),
      wait_seconds: after === null ? 0 : HubWorks.WAIT_SECONDS,
    });
    if ('refused' in reply) return null;
    const { board, cursor } = reply.value;
    const row = (Array.isArray(board) ? (board as BoardRow[]) : []).find(
      (b) => b.chat_id === chatId,
    );
    return {
      item: row ? HubWorks.item(row) : null,
      cursor: typeof cursor === 'number' ? cursor : null,
    };
  }

  /** 상태판을 한 번 읽는다. 다음 커서를 돌려준다 */
  private async read(after: number | null, wait: number, round = this.round) {
    const reply = await this.caller.call('agent_updates', {
      ...(after === null ? {} : { after }),
      wait_seconds: wait,
    });
    if ('refused' in reply) throw new Error(reply.refused.message);
    if (this.round !== round) return null;
    const board = Array.isArray(reply.value.board) ? (reply.value.board as BoardRow[]) : [];
    this.items = board.flatMap((row) => HubWorks.item(row) ?? []);
    this.loaded = true;
    return typeof reply.value.cursor === 'number' ? reply.value.cursor : null;
  }

  /** 웹 · 쓰던 도구에서 연 것은 폴더가 있으면 코드 작업으로 본다 */
  private static kind(row: BoardRow): JobKind {
    if (row.kind === 'code' || row.kind === 'desktop') return row.kind;
    return row.place ? 'code' : 'desktop';
  }

  private static place({ place: p }: BoardRow): WorkPlace | null {
    if (typeof p?.dir !== 'string') return null;
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    return { dir: p.dir, copy: text(p.copy), branch: text(p.branch) };
  }

  private static item(row: BoardRow): WorkItem | null {
    if (typeof row.chat_id !== 'string') return null;
    const ask = typeof row.ask === 'string' && row.ask ? row.ask : null;
    const state = HubWorks.STATES[String(row.state)] ?? 'working';
    const p = row.progress;
    const from = HubWorks.FROM.includes(String(row.asked_from)) ? row.asked_from : 'web';
    return {
      chatId: row.chat_id,
      title: String(row.title ?? ''),
      from: from as WorkFrom,
      // 끝난 회차가 물은 것이 있으면 답을 기다리는 것
      state: ask && state === 'done' ? 'asking' : state,
      ask,
      progress:
        p && typeof p.done === 'number' && typeof p.total === 'number'
          ? { done: p.done, total: p.total }
          : null,
      doing: '',
      queued: false,
      kind: HubWorks.kind(row),
      place: HubWorks.place(row),
      rivals: row.rivals === true,
      at: String(row.updated_at ?? ''),
    };
  }
}
