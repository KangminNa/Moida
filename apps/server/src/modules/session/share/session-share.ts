import { BaseEntity } from '../../platform';
import type { ShareMarkMark, ShareMarkNew } from '../session.tables';

// 사람의 AI 도구에 붙인 세션을 고친 한 줄 (F3, docs/세션.md 11장). 추가만
//   misfit 그 질문에 안 맞은 회차 (성적에만) · withhold 이 세션을 보내지 않기 (기기가) · undo 되돌리기 (관리자가 웹에서만)
export class SessionShare extends BaseEntity {
  /** 기기가 남길 수 있는 것: 막는 쪽만 */
  static readonly BY_DEVICE: readonly ShareMarkMark[] = ['misfit', 'withhold'];

  private constructor(private readonly mark: ShareMarkNew) {
    super(mark.id, 1);
  }

  /** 앱에서: 그 기기가 붙인 계획(planId)의 회차 하나를 보고. 보내지 않기는 세션 전체에 걸린다 */
  static byDevice(
    who: { spaceId: string; deviceId: string },
    at: { planId: string; sessionId: string; n: number },
    mark: ShareMarkMark,
    now: Date,
  ): SessionShare {
    return new SessionShare({
      id: SessionShare.newId(),
      space_id: who.spaceId,
      session_id: at.sessionId,
      mark,
      n: mark === 'misfit' ? at.n : null,
      plan_id: at.planId,
      device_id: who.deviceId,
      created_at: now,
    });
  }

  /** 웹에서: 다시 보내기 */
  static undo(spaceId: string, sessionId: string, now: Date): SessionShare {
    return new SessionShare({
      id: SessionShare.newId(),
      space_id: spaceId,
      session_id: sessionId,
      mark: 'undo',
      n: null,
      plan_id: null,
      device_id: null,
      created_at: now,
    });
  }

  get row(): ShareMarkNew {
    return this.mark;
  }
}
