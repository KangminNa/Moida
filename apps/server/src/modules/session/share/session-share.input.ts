import { BaseRequest } from '../../platform';
import type { ShareMarkMark } from '../session.tables';
import { SessionShare } from './session-share';

// 붙인 세션 보기 · 고치기의 입력 (F3, docs/세션.md 11장)

/** MCP session_share_mark { request_id, plan_id, session_id, n, mark: misfit · withhold } */
export class SessionShareMarkInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly planId: string,
    readonly sessionId: string,
    readonly n: number,
    readonly mark: ShareMarkMark,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionShareMarkInput {
    return BaseRequest.read(raw, (f) => {
      const mark = f.text('mark', 10) as ShareMarkMark;
      if (!SessionShare.BY_DEVICE.includes(mark))
        f.reject('mark', `${SessionShare.BY_DEVICE.join(' · ')} 중 하나예요`);
      return new SessionShareMarkInput(
        f.requestId('request_id'),
        f.uuid('plan_id'),
        f.uuid('session_id'),
        f.integer('n', 1, 2_147_483_647),
        mark,
      );
    });
  }
}

/** POST api/sessions/share-undo { requestId, sessionId } */
export class SessionShareUndoInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly sessionId: string,
  ) {
    super();
  }

  static from(raw: unknown): SessionShareUndoInput {
    return BaseRequest.read(
      raw,
      (f) => new SessionShareUndoInput(f.requestId(), f.uuid('sessionId')),
    );
  }
}
