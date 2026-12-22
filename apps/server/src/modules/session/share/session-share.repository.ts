import { BaseRepository, type Row } from '../../platform';
import { shareMarks } from '../session.schema';
import type { SessionShare } from './session-share';

// session.share_marks (F3). 추가만 한다 (트리거가 고치기 · 지우기를 막는다)
export class SessionShareRepository extends BaseRepository<SessionShare> {
  protected toEntity(_row: Row): SessionShare {
    throw new Error('붙인 세션 고치기는 다시 불러오지 않아요');
  }

  async add(mark: SessionShare): Promise<void> {
    await this.insertRows(shareMarks, mark.row);
  }
}
