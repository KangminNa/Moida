import { BaseRequest, type RequestFields } from '../../platform';
import { ChatRival } from './chat-rival.policy';

export type RivalWish = { readonly engine: string; readonly model: string };

/** 같은 일을 맡길 후보 (O4b): [{ engine, model? }] 둘이나 셋. 이름과 겹침은 ChatRival이 본다 */
export function rivalsOf(f: RequestFields): readonly RivalWish[] {
  const rivals = f.optionalNestedList('rivals', ChatRival.MAX);
  if (rivals.length > 0 && rivals.length < ChatRival.MIN)
    f.reject('rivals', `후보는 ${ChatRival.MIN}~${ChatRival.MAX}개예요`);
  return rivals.map((r) => ({
    engine: r.text('engine', 40),
    model: r.optionalText('model', 80) ?? '',
  }));
}

/** GET /api/chats/:id/rivals/:turn */
export class RivalTurnInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly turn: number,
  ) {
    super();
  }

  static from(id: string, turn: string): RivalTurnInput {
    return BaseRequest.read(
      { id, turn: Number(turn) },
      (f) => new RivalTurnInput(f.uuid('id'), f.integer('turn', 1, 1_000_000)),
    );
  }
}

/** POST /api/chats/:id/rivals/:turn/pick { version, taskId }: taskId가 null이면 모두 쓰지 않는다. version은 회차의 것 */
export class PickRivalInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly turn: number,
    readonly version: number,
    readonly taskId: string | null,
  ) {
    super();
  }

  static from(id: string, turn: string, raw: unknown): PickRivalInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read({ ...body, id, turn: Number(turn) }, (f) => {
      const at = f.integer('turn', 1, 1_000_000);
      if (body.taskId === undefined) f.reject('taskId', '고른 후보의 id나 null이어야 해요');
      const taskId = body.taskId === null ? null : f.uuid('taskId');
      return new PickRivalInput(f.uuid('id'), at, f.version(), taskId);
    });
  }

  /** MCP pick_rival { chat_id, turn, version, task_id | none: true }. 빠뜨린 것이 모두 버리기가 되지 않게 none을 따로 받는다 */
  static ofApp(raw: unknown): PickRivalInput {
    return BaseRequest.read(raw, (f) => {
      const { task_id: chosen } = (raw ?? {}) as Record<string, unknown>;
      const none = f.optionalBoolean('none');
      if (none === (chosen !== undefined)) f.reject('task_id', '고른 후보의 id나 none이어야 해요');
      const taskId = none ? null : f.uuid('task_id');
      return new PickRivalInput(
        f.uuid('chat_id'),
        f.integer('turn', 1, 1_000_000),
        f.version(),
        taskId,
      );
    });
  }
}

/** MCP chat_rivals { chat_id? } */
export class ChatRivalsInput extends BaseRequest {
  private constructor(readonly chatId: string | null) {
    super();
  }

  static from(raw: unknown): ChatRivalsInput {
    const { chat_id: id } = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      raw,
      (f) => new ChatRivalsInput(id === undefined ? null : f.uuid('chat_id')),
    );
  }
}
