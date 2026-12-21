import { BaseRepository, type Row } from '../../platform';
import { planMarks } from '../session.schema';
import type { SessionMark } from './session-mark';

// session.plan_marks (C4a). 추가만 한다 (트리거가 고치기 · 지우기를 막는다)
export class SessionMarkRepository extends BaseRepository<SessionMark> {
  protected toEntity(_row: Row): SessionMark {
    throw new Error('계획 고치기는 다시 불러오지 않아요');
  }

  async add(mark: SessionMark): Promise<void> {
    await this.insertRows(planMarks, mark.row);
  }
}
