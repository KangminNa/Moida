import { BaseRequest, type RequestFields } from '../../platform';
import { TodoCard, type TodoPlace, type TodoSource } from './todo-card';

/** 카드 한 장, 또는 addTo의 카드에 덧붙일 것 */
export type TodoOffer = {
  readonly addTo: string | null;
  readonly title: string;
  readonly detail: string;
  readonly sources: readonly TodoSource[];
  readonly places: readonly TodoPlace[];
};

/** MCP todo_offer { cards } */
export class OfferTodosInput extends BaseRequest {
  static readonly CARDS_MAX = 8;
  static readonly WHO_MAX = 100;
  static readonly SOURCE_MAX = 200;
  static readonly PATH_MAX = 300;

  private constructor(readonly cards: readonly TodoOffer[]) {
    super();
  }

  static from(raw: unknown): OfferTodosInput {
    return BaseRequest.read(raw, (f) => {
      const cards = f.nestedList('cards', OfferTodosInput.CARDS_MAX).map(OfferTodosInput.card);
      if (cards.length === 0) f.reject('cards', '한 장부터예요');
      return new OfferTodosInput(cards);
    });
  }

  private static card(f: RequestFields): TodoOffer {
    const addTo = f.optionalUuid('add_to');
    const title =
      addTo === null
        ? f.text('title', TodoCard.TITLE_MAX)
        : (f.optionalText('title', TodoCard.TITLE_MAX) ?? '');
    return {
      addTo,
      title,
      detail: f.text('detail', TodoCard.DETAIL_MAX),
      sources: f.optionalNestedList('sources', TodoCard.SOURCES_MAX).map((s) => ({
        who: s.text('who', OfferTodosInput.WHO_MAX),
        title: s.text('title', OfferTodosInput.SOURCE_MAX),
      })),
      places: f.optionalNestedList('places', TodoCard.PLACES_MAX).map((p) => ({
        path: p.text('path', OfferTodosInput.PATH_MAX),
        line: p.optionalInteger('line', 1, 10_000_000),
      })),
    };
  }
}

/** GET /api/todo-cards?chatId= : 한 대화의 카드 전부, 없으면 끝나지 않은 카드 전부 */
export class TodoCardsInput extends BaseRequest {
  private constructor(readonly chatId: string | null) {
    super();
  }

  static from(query: unknown): TodoCardsInput {
    return BaseRequest.read(query, (f) => new TodoCardsInput(f.optionalUuid('chatId')));
  }
}

/** POST /api/todo-cards/:id/start { version, folder?, copy? }. folder가 없으면 카드의 폴더, copy면 저장소 사본에서 */
export class StartTodoInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly folder: string | null,
    readonly copy: boolean,
  ) {
    super();
  }

  static from(id: string, body: unknown): StartTodoInput {
    return BaseRequest.read({ ...(body as object | null), id }, (f) => StartTodoInput.of(f, 'id'));
  }

  /** MCP todo_start { card_id, version, folder?, copy? } */
  static ofApp(raw: unknown): StartTodoInput {
    return BaseRequest.read(raw, (f) => StartTodoInput.of(f, 'card_id'));
  }

  private static of(f: RequestFields, id: string): StartTodoInput {
    return new StartTodoInput(
      f.uuid(id),
      f.version(),
      f.optionalText('folder', 500),
      f.optionalBoolean('copy'),
    );
  }
}

/** PATCH /api/todo-cards/:id { version, action } */
export class ActTodoInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly action: (typeof TodoCard.ACTIONS)[number],
  ) {
    super();
  }

  static from(id: string, body: unknown): ActTodoInput {
    return BaseRequest.read({ ...(body as object | null), id }, (f) => ActTodoInput.of(f, 'id'));
  }

  /** MCP todo_act { card_id, version, action } */
  static ofApp(raw: unknown): ActTodoInput {
    return BaseRequest.read(raw, (f) => ActTodoInput.of(f, 'card_id'));
  }

  private static of(f: RequestFields, id: string): ActTodoInput {
    const said = f.text('action', 20);
    const action = TodoCard.ACTIONS.find((a) => a === said);
    if (!action) f.reject('action', `${TodoCard.ACTIONS.join(' · ')} 중 하나예요`);
    return new ActTodoInput(f.uuid(id), f.version(), action ?? 'drop');
  }
}
