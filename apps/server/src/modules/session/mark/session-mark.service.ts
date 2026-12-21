import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Idempotency } from '../../platform';
import { SessionMark } from './session-mark';
import type { SessionMarkInput } from './session-mark.input';
import { SessionMarkQuery } from './session-mark.query';
import { SessionMarkRepository } from './session-mark.repository';
import type { SessionMarksView } from './session-mark.view';

// 계획 칩의 고치기 쓰기 (C4a, docs/세션.md 10장). 주인만: 사람의 판단이어야 배우기의 신호가 된다 (Moda · 기기는 403).
// 그 대화의 계획이나 읽기에 나온 세션만 고친다 (넣을 세션은 입력의 @로). 같은 requestId는 한 번만
@Injectable()
export class SessionMarkService extends BaseService {
  private static readonly ACTION = 'session_plan_mark';

  constructor(
    db: Database,
    private readonly marks: SessionMarkQuery,
  ) {
    super(db);
  }

  async mark(actor: Actor, req: SessionMarkInput): Promise<SessionMarksView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.marks.assertMarkable(actor, req.chatId, req.sessionId);
    await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, SessionMarkService.ACTION);
      if (await once.previous()) return;
      const mark = SessionMark.put(
        { spaceId, chatId: req.chatId },
        { sessionId: req.sessionId, n: req.n },
        req.mark,
        req.requestId,
        new Date(),
      );
      await new SessionMarkRepository(tx).add(mark);
      await once.remember({ id: mark.id });
    });
    return this.marks.marks(actor, req.chatId);
  }
}
