import type { PlanMarkRow } from '../session.tables';

// 계획 칩의 고치기 (C4a). POST api/sessions/plan-marks의 답 (GET api/sessions/uses의 marks와 같은 모양)
export class SessionMarksView {
  constructor(
    private readonly chatId: string,
    private readonly rows: readonly (Pick<
      PlanMarkRow,
      'session_id' | 'n' | 'mark' | 'created_at'
    > & {
      title: string | null;
    })[],
  ) {}

  toJSON() {
    return {
      chatId: this.chatId,
      marks: this.rows.map((m) => ({
        sessionId: m.session_id,
        n: m.n,
        title: m.title,
        mark: m.mark as 'drop' | 'pin',
        at: m.created_at,
      })),
    };
  }
}
