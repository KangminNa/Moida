import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import type { PlanPrefChoose } from '../session.tables';
import { SessionPref } from './session-pref';
import { SessionPrefView } from './session-pref.view';

// 지난 세션을 고르는 방법 읽기 (C5a). 화면은 계획 성적(plan-stats)의 choose로 읽는다
@Injectable()
export class SessionPrefQuery extends BaseQuery {
  async pref(actor: Actor): Promise<SessionPrefView> {
    actor.assertOwner();
    return new SessionPrefView(await SessionPrefQuery.chooseOf(this.sql, actor.requireSpace()));
  }

  static async chooseOf(sql: BaseQuery['sql'], spaceId: string): Promise<PlanPrefChoose> {
    const [last] = await sql<{ choose: PlanPrefChoose }[]>`
      SELECT choose FROM session.plan_prefs WHERE space_id = ${spaceId}
       ORDER BY created_at DESC, id DESC LIMIT 1`;
    return last?.choose ?? SessionPref.DEFAULT;
  }
}
