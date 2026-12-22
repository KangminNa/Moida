import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Idempotency } from '../../platform';
import { SessionPref } from './session-pref';
import type { SessionPrefInput } from './session-pref.input';
import { SessionPrefQuery } from './session-pref.query';
import { SessionPrefRepository } from './session-pref.repository';
import type { SessionPrefView } from './session-pref.view';

// 지난 세션을 고르는 방법 바꾸기 (C5a, docs/세션.md 10장). 주인만. 다음 말부터 쓴다. 같은 requestId는 한 번만
@Injectable()
export class SessionPrefService extends BaseService {
  private static readonly ACTION = 'session_plan_pref';

  constructor(
    db: Database,
    private readonly prefs: SessionPrefQuery,
  ) {
    super(db);
  }

  async put(actor: Actor, req: SessionPrefInput): Promise<SessionPrefView> {
    actor.assertOwner();
    const pref = SessionPref.put(actor.requireSpace(), req.choose, req.requestId, new Date());
    await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, SessionPrefService.ACTION);
      if (await once.previous()) return;
      await new SessionPrefRepository(tx).add(pref);
      await once.remember({ id: pref.id });
    });
    return this.prefs.pref(actor);
  }
}
