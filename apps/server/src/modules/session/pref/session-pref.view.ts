import type { PlanPrefChoose } from '../session.tables';

/** 지난 세션을 고르는 방법 (C5a) */
export class SessionPrefView {
  constructor(private readonly choose: PlanPrefChoose) {}

  toJSON() {
    return { choose: this.choose };
  }
}
