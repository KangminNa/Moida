import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Idempotency } from '../../platform';
import { SessionShare } from './session-share';
import type { SessionShareMarkInput, SessionShareUndoInput } from './session-share.input';
import { SessionShareQuery } from './session-share.query';
import { SessionShareRepository } from './session-share.repository';
import type { SessionSharedView, SessionWithheldView } from './session-share.view';

// 붙인 세션 고치기 (F3, docs/세션.md 11장). 앱(기기)은 자기가 붙인 것을 막기만 하고, 다시 보내기는 관리자가 웹에서만 한다
@Injectable()
export class SessionShareService extends BaseService {
  private static readonly MARK = 'session_share_mark';
  private static readonly UNDO = 'session_share_undo';

  constructor(
    db: Database,
    private readonly shares: SessionShareQuery,
  ) {
    super(db);
  }

  async mark(actor: Actor, req: SessionShareMarkInput): Promise<SessionSharedView> {
    await this.shares.assertShared(actor, req);
    const who = SessionShareQuery.deviceOf(actor);
    const mark = SessionShare.byDevice(who, req, req.mark, new Date());
    await this.once(actor, req.requestId, SessionShareService.MARK, mark);
    return this.shares.shared(actor);
  }

  async undo(actor: Actor, req: SessionShareUndoInput): Promise<SessionWithheldView> {
    await this.shares.assertSession(actor, req.sessionId);
    const mark = SessionShare.undo(actor.requireSpace(), req.sessionId, new Date());
    await this.once(actor, req.requestId, SessionShareService.UNDO, mark);
    return this.shares.withheld(actor);
  }

  private once(actor: Actor, requestId: string, action: string, mark: SessionShare): Promise<void> {
    return this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, requestId, action);
      if (await once.previous()) return;
      await new SessionShareRepository(tx).add(mark);
      await once.remember({ id: mark.id });
    });
  }
}
