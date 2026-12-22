import { BaseRepository, type Row } from '../../platform';
import { planPrefs } from '../session.schema';
import type { SessionPref } from './session-pref';

// session.plan_prefs (C5a). 추가만 한다 (트리거가 고치기 · 지우기를 막는다)
export class SessionPrefRepository extends BaseRepository<SessionPref> {
  protected toEntity(_row: Row): SessionPref {
    throw new Error('고르는 방법은 다시 불러오지 않아요');
  }

  async add(pref: SessionPref): Promise<void> {
    await this.insertRows(planPrefs, pref.row);
  }
}
