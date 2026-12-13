import type { Row } from '../base/database';
import { TableRepository } from '../base/table-repository';
import { errorMarks } from '../platform.schema';
import type { ErrorMarkRow } from '../platform.tables';
import { ErrorMark } from './error-mark';

// platform.error_marks ↔ ErrorMark. 공간을 모르고 난 오류(요청자를 알아보기 전 · 서버 자신)도
// 그 공간의 것으로 본다: 서버에 공간이 하나라서다 (보안 기록과 같다)
export class ErrorMarkRepository extends TableRepository<ErrorMarkRow, ErrorMark> {
  protected readonly table = errorMarks;
  protected readonly noun = '오류';

  protected toEntity(row: ErrorMarkRow): ErrorMark {
    return ErrorMark.restore(row);
  }

  protected override select(spaceId: string, id: string, lock: boolean): Promise<readonly Row[]> {
    return this.sql`
      SELECT * FROM platform.error_marks
       WHERE id = ${id} AND (space_id = ${spaceId} OR space_id IS NULL)
      ${lock ? this.sql`FOR UPDATE` : this.sql``}`;
  }
}
