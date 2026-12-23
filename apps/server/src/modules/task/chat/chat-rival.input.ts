import { BaseRequest } from '../../platform';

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
}
