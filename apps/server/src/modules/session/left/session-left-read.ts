import { type LearnGiven, SessionLearnRead } from '../learn/session-learn-read';
import type { LeftReadRow } from '../session.tables';

/** 꺼낼 때 모델에게 준 것 */
export interface LeftGiven extends LearnGiven {
  /** k1부터의 결론 id와 그 말이 나온 때 */
  readonly left: readonly { readonly id: string; readonly at: string }[];
}

/** 세션 하나를 남은 일과 어디까지 견줬나 (session.left_reads) */
export class SessionLeftRead extends SessionLearnRead<LeftGiven> {
  static open(spaceId: string, sessionId: string, now: Date): SessionLeftRead {
    return new SessionLeftRead(SessionLearnRead.blank(spaceId, sessionId, now), true);
  }

  static restore(row: LeftReadRow): SessionLeftRead {
    return new SessionLeftRead(row);
  }
}
