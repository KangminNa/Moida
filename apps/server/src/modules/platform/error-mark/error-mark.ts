import { RuleViolation } from '../base/errors';
import { TableEntity } from '../base/table-entity';
import { ValueList } from '../base/value-list';
import {
  ERROR_MARK_STATUS,
  type ErrorMarkNew,
  type ErrorMarkRow,
  type ErrorMarkSettledBy,
  type ErrorMarkStatus,
} from '../platform.tables';
import { ErrorMarkView } from './error-mark.view';

// 모은 오류 한 줄의 상태 (스스로 고치기, 2026-12-12). 줄은 서버가 남기고(ErrorMarkLog), 여기서는 정하기만 한다.
//   open → fixing   고치는 중. 메모에 무엇을 고쳤는지 · PR 주소 (Moda · 관리자)
//   open · fixing → ignored   우리 코드 탓이 아님 (바깥 서비스 장애 · 사람의 설정 · 일의 내용). 메모에 까닭 (Moda · 관리자)
//   fixing · ignored · fixed → open   다시 보기 (관리자. Moda는 고치기를 그만둘 때 fixing → open만: Moda는 open · fixing에서만 바꾼다)
//   open · fixing → fixed   고쳐졌다고 사람이 정한다 (관리자만). 서버는 배포 뒤 조용하면 fixing → fixed (ErrorMarkLog.quiet)
// 같은 상태로 다시 정하면 메모만 바꾼다 (두 번 불려도 같다). 줄을 지우지 않는다
export class ErrorMark extends TableEntity<ErrorMarkRow, ErrorMarkNew> {
  static readonly NOTE_MAX = 1000;
  private static readonly NEEDS_NOTE: readonly ErrorMarkStatus[] = ['fixing', 'ignored'];
  private static readonly FROM: Readonly<Record<ErrorMarkStatus, readonly ErrorMarkStatus[]>> = {
    open: ['fixing', 'ignored', 'fixed'],
    fixing: ['open', 'ignored', 'fixed'],
    ignored: ['open'],
    fixed: ['open'],
  };

  private constructor(row: ErrorMarkRow) {
    super(row);
  }

  static restore(row: ErrorMarkRow): ErrorMark {
    return new ErrorMark(row);
  }

  /** 상태를 정한다. 에이전트는 fixed로도, 우리 탓 아님 · 고친 것을 다시 열지도 못한다 */
  settle(state: string, note: string, by: ErrorMarkSettledBy, now: Date): void {
    if (!ValueList.has(ERROR_MARK_STATUS, state))
      throw new RuleViolation(`모르는 상태예요: ${state}`).because('error_state');
    const text = note.trim().slice(0, ErrorMark.NOTE_MAX);
    if (ErrorMark.NEEDS_NOTE.includes(state) && text === '')
      throw new RuleViolation('메모가 필요해요 (고친 곳 · PR, 또는 까닭)').because('error_note');
    const from = this.row.status;
    if (state !== from) {
      if (!ErrorMark.FROM[from].includes(state))
        throw new RuleViolation(`${from}에서 ${state}(으)로 바꿀 수 없어요`).because('error_state');
      const agentMay = state !== 'fixed' && (from === 'open' || from === 'fixing');
      if (by === 'agent' && !agentMay)
        throw new RuleViolation('Moda는 이 상태로 바꿀 수 없어요').because('error_state');
      this.put('status', state);
    }
    if (text !== '' || state !== from) this.put('note', text || this.row.note);
    this.put('settled_by', by);
    this.put('settled_at', now);
  }

  view(): ErrorMarkView {
    return new ErrorMarkView(this.row);
  }
}
