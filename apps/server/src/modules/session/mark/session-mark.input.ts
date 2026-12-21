import { BaseRequest } from '../../platform';
import type { PlanMarkMark } from '../session.tables';
import { SessionMark } from './session-mark';

// 계획 칩의 고치기 입력 (C4a, docs/세션.md 10장)

/** POST api/sessions/plan-marks { requestId, chatId, sessionId, n?, mark: drop · pin · undo }. n을 비우면 세션 전체 */
export class SessionMarkInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly chatId: string,
    readonly sessionId: string,
    readonly n: number | null,
    readonly mark: PlanMarkMark,
  ) {
    super();
  }

  static from(raw: unknown): SessionMarkInput {
    return BaseRequest.read(raw, (f) => {
      const mark = f.text('mark', 10) as PlanMarkMark;
      if (!SessionMark.MARKS.includes(mark))
        f.reject('mark', `${SessionMark.MARKS.join(' · ')} 중 하나예요`);
      return new SessionMarkInput(
        f.requestId(),
        f.uuid('chatId'),
        f.uuid('sessionId'),
        f.optionalInteger('n', 1, 2_147_483_647),
        mark,
      );
    });
  }
}
