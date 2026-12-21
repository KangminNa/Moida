import { BaseEntity } from '../../platform';
import type { PlanMarkMark, PlanMarkNew } from '../session.tables';

// 계획 칩의 고치기 한 줄 (C4a, docs/세션.md 10장). 사람이 대화의 계획 칩에서 회차(또는 세션 전체)를 빼거나 늘 넣고, 되돌린다.
// 그 대화의 다음 계획부터 쓴다. 지금 걸린 것은 (대화, 세션, 회차)마다 마지막 줄 (undo면 없음). 추가만
export class SessionMark extends BaseEntity {
  static readonly MARKS: readonly PlanMarkMark[] = ['drop', 'pin', 'undo'];

  private constructor(private readonly mark: PlanMarkNew) {
    super(mark.id, 1);
  }

  static put(
    who: { spaceId: string; chatId: string },
    target: { sessionId: string; n: number | null },
    mark: PlanMarkMark,
    requestId: string,
    now: Date,
  ): SessionMark {
    return new SessionMark({
      id: SessionMark.newId(),
      space_id: who.spaceId,
      chat_id: who.chatId,
      session_id: target.sessionId,
      n: target.n,
      mark,
      request_id: requestId,
      created_at: now,
    });
  }

  get row(): PlanMarkNew {
    return this.mark;
  }
}
