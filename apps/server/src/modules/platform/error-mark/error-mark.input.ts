import { BaseRequest } from '../base/base-request';
import { ERROR_MARK_STATUS } from '../platform.tables';
import { ErrorMark } from './error-mark';

/**
 * 오류 목록: GET api/error-marks?status=, MCP error_marks { status?, id? }.
 * status: open · fixing · fixed · ignored · all (없으면 open과 fixing), id면 그 하나 (스택까지)
 */
export class ErrorMarksInput extends BaseRequest {
  private static readonly STATES = [...ERROR_MARK_STATUS, 'all'];

  private constructor(
    readonly status: string | null,
    readonly id: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ErrorMarksInput {
    return BaseRequest.read(raw, (f) => {
      const status = f.optionalText('status', 10);
      if (status !== null && !ErrorMarksInput.STATES.includes(status))
        f.reject('status', `${ErrorMarksInput.STATES.join(' · ')} 가운데 하나여야 해요`);
      return new ErrorMarksInput(status, f.optionalText('id', 36) === null ? null : f.uuid('id'));
    });
  }

  /** 읽을 상태들 */
  get statuses(): readonly string[] {
    if (this.status === 'all') return ERROR_MARK_STATUS;
    return this.status === null ? ['open', 'fixing'] : [this.status];
  }
}

/** POST api/error-marks/:id/settle { state, note? } · MCP error_mark_settle { id, state, note } */
export class SettleErrorMarkInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly state: string,
    readonly note: string,
  ) {
    super();
  }

  /** pathId: REST 경로의 id (MCP는 raw의 id) */
  static from(raw: unknown, pathId?: unknown): SettleErrorMarkInput {
    const body = typeof raw === 'object' && raw !== null ? raw : {};
    const source = pathId === undefined ? body : { ...body, id: pathId };
    return BaseRequest.read(source, (f) => {
      return new SettleErrorMarkInput(
        f.uuid('id'),
        f.text('state', 10),
        f.optionalText('note', ErrorMark.NOTE_MAX) ?? '',
      );
    });
  }
}
