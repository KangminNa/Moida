import type { TodoCardRow } from '../task.tables';

/** 화면의 상태: 시작 전 · 하는 중 · 확인할 것 · 안 함 · 끝남. 가운데 둘은 시작한 대화의 상태다 */
export type TodoStage = 'ready' | 'doing' | 'check' | 'dropped' | 'done';

/** 카드와 함께 읽은 것 */
export type TodoCardLine = Omit<TodoCardRow, 'sources' | 'places' | 'notes'> & {
  sources: { who: string; title: string }[];
  places: { path: string; line: number | null }[];
  notes: { text: string; taskId: string; at: string }[];
  /** 나온 대화의 주인 (null이면 관리자) */
  owner_id: string | null;
  stage: TodoStage;
};

/** 할 일 카드 한 장 */
export class TodoCardView {
  constructor(private readonly row: Readonly<TodoCardLine>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      chatId: r.chat_id,
      taskId: r.task_id,
      title: r.title,
      detail: r.detail,
      sources: r.sources,
      places: r.places,
      notes: r.notes,
      hubId: r.hub_id,
      folder: r.folder,
      stage: r.stage,
      startedChatId: r.stage === 'ready' ? null : r.started_chat_id,
      ownerId: r.owner_id,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

export class TodoCardListView {
  constructor(private readonly rows: readonly Readonly<TodoCardLine>[]) {}

  toJSON() {
    return { cards: this.rows.map((r) => new TodoCardView(r).toJSON()) };
  }
}

/** MCP todo_cards의 답 (Moida 앱의 "Moda 일" 탭, 3b) */
export class TodoCardsOfAppView {
  constructor(private readonly rows: readonly Readonly<TodoCardLine>[]) {}

  toJSON() {
    return {
      cards: this.rows.map((r) => ({
        card_id: r.id,
        title: r.title,
        detail: r.detail,
        sources: r.sources,
        places: r.places,
        notes: r.notes.map((n) => n.text),
        folder: r.folder,
        stage: r.stage,
        chat_id: r.stage === 'ready' ? null : r.started_chat_id,
        version: r.version,
      })),
    };
  }
}

/** MCP todo_start · todo_act의 답 */
export class TodoPressedView {
  constructor(
    private readonly id: string,
    private readonly version: number,
    private readonly startedChatId: string | null,
  ) {}

  toJSON() {
    return { card_id: this.id, version: this.version, chat_id: this.startedChatId };
  }
}

/** 시작 · 안 함 · 끝냄의 답: 화면은 목록을 다시 읽는다 */
export class TodoCardChangedView {
  constructor(
    private readonly id: string,
    private readonly version: number,
    private readonly startedChatId: string | null,
  ) {}

  toJSON() {
    return { id: this.id, version: this.version, startedChatId: this.startedChatId };
  }
}

/** MCP todo_offer의 답: 만든 카드(added: false)와 덧붙인 카드(added: true) */
export class TodosOfferedView {
  constructor(private readonly cards: readonly { id: string; title: string; added: boolean }[]) {}

  toJSON() {
    return { cards: this.cards };
  }
}
