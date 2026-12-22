import { BaseRequest } from '../../platform';
import type { PlanPrefChoose } from '../session.tables';
import { SessionPref } from './session-pref';

/** POST api/sessions/plan-prefs { requestId, choose: model · score } (C5a) */
export class SessionPrefInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly choose: PlanPrefChoose,
  ) {
    super();
  }

  static from(raw: unknown): SessionPrefInput {
    return BaseRequest.read(raw, (f) => {
      const choose = f.text('choose', 10) as PlanPrefChoose;
      if (!SessionPref.CHOOSE.includes(choose))
        f.reject('choose', `${SessionPref.CHOOSE.join(' · ')} 중 하나예요`);
      return new SessionPrefInput(f.requestId(), choose);
    });
  }
}
