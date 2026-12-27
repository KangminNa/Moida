import { BaseEntity, Conflict, RuleViolation, TableEntity } from '../../platform';
import type { TodoCardNew, TodoCardRow } from '../task.tables';

/** 이 일이 나온 글 하나 */
export type TodoSource = { readonly who: string; readonly title: string };
/** 볼 코드 한 곳 */
export type TodoPlace = { readonly path: string; readonly line: number | null };
/** 뒤에 온 같은 일의 글로 덧붙인 말 */
export type TodoNote = { readonly text: string; readonly taskId: string; readonly at: string };
/** Moda가 적은 카드의 글 */
export type TodoText = {
  readonly title: string;
  readonly detail: string;
  readonly sources: readonly TodoSource[];
  readonly places: readonly TodoPlace[];
};
/** 사람이 카드에 하는 일 (시작 말고) */
export type TodoAction = 'drop' | 'finish' | 'reopen';

// 할 일 카드 한 장 (task.todo_cards, 2026-12-27, docs/허브.md 8q장). Moda는 만들고 덧붙이기만 하고
// 시작 · 안 함 · 끝냄은 사람이 한다. 하는 중인지 확인할 것인지는 시작한 대화의 상태라 여기에 적지 않는다 (TodoCardQuery)
export class TodoCard extends TableEntity<TodoCardRow, TodoCardNew> {
  static readonly TITLE_MAX = 120;
  static readonly DETAIL_MAX = 1000;
  static readonly SOURCES_MAX = 30;
  static readonly PLACES_MAX = 10;
  static readonly NOTES_MAX = 20;
  static readonly ACTIONS: readonly TodoAction[] = ['drop', 'finish', 'reopen'];

  static open(
    from: Pick<TodoCardNew, 'space_id' | 'chat_id' | 'task_id' | 'hub_id' | 'folder'>,
    text: TodoText,
    now: Date,
  ): TodoCard {
    return new TodoCard(
      {
        id: BaseEntity.newId(),
        ...from,
        title: TodoCard.line(text.title),
        detail: text.detail.trim(),
        sources: text.sources,
        places: text.places,
        notes: [],
        state: 'open',
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: TodoCardRow): TodoCard {
    return new TodoCard(row);
  }

  /** 한 줄로 (제목은 새 대화의 이름이 된다) */
  static line(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get chatId(): string {
    return this.row.chat_id;
  }

  get title(): string {
    return this.row.title;
  }

  get hubId(): string | null {
    return this.row.hub_id;
  }

  get folder(): string | null {
    return this.row.folder;
  }

  get startedChatId(): string | null {
    return this.row.started_chat_id;
  }

  get content(): TodoText & { readonly notes: readonly TodoNote[] } {
    const { title, detail } = this.row;
    return {
      title,
      detail,
      sources: this.row.sources as TodoSource[],
      places: this.row.places as TodoPlace[],
      notes: this.row.notes as TodoNote[],
    };
  }

  /** 같은 일을 말하는 새 글: 근거와 덧붙인 말만 더한다. 처음 적은 할 일은 그대로 둔다 */
  add(taskId: string, text: Omit<TodoText, 'title'>, now: Date): void {
    if (this.row.state === 'dropped' || this.row.state === 'done')
      throw new RuleViolation('끝난 카드예요. 새 카드로 만들어요').because('card_closed');
    const { sources, places, notes } = this.content;
    const said = text.detail.trim();
    if (!notes.some((n) => n.taskId === taskId && n.text === said)) {
      if (notes.length >= TodoCard.NOTES_MAX)
        throw new RuleViolation(`덧붙인 말은 ${TodoCard.NOTES_MAX}개까지예요`).because('card_full');
      this.put('notes', [...notes, { text: said, taskId, at: now.toISOString() }]);
    }
    const heard = text.sources.filter(
      (s) => !sources.some((had) => had.who === s.who && had.title === s.title),
    );
    this.put('sources', [...sources, ...heard].slice(0, TodoCard.SOURCES_MAX));
    const seen = text.places.filter(
      (p) => !places.some((had) => had.path === p.path && had.line === p.line),
    );
    this.put('places', [...places, ...seen].slice(0, TodoCard.PLACES_MAX));
    this.put('updated_at', now);
  }

  /** 새 대화로 시작했다. 앞서 시작한 대화가 휴지통에 있을 때만 다시 시작한다 (부르는 쪽이 본다) */
  start(chatId: string, folder: string | null, now: Date): void {
    if (this.row.state === 'dropped' || this.row.state === 'done')
      throw new Conflict('시작할 수 없는 카드예요').because('card_closed');
    this.put('state', 'started');
    this.put('started_chat_id', chatId);
    this.put('folder', folder);
    this.put('updated_at', now);
  }

  /** running: 시작한 대화가 있고 휴지통에 있지 않다. 휴지통에 있으면 시작 전과 같다 */
  act(action: TodoAction, running: boolean, now: Date): void {
    const { state } = this.row;
    if (action === 'drop' && (state === 'open' || (state === 'started' && !running))) {
      this.put('state', 'dropped');
      this.put('started_chat_id', null);
    } else if (action === 'finish' && state === 'started') this.put('state', 'done');
    else if (action === 'reopen' && state === 'dropped') this.put('state', 'open');
    else if (action === 'reopen' && state === 'done') this.put('state', 'started');
    else throw new Conflict('그사이 바뀐 카드예요').because('card_moved');
    this.put('updated_at', now);
  }
}
