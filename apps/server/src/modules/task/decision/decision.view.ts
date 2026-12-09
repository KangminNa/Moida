import type { DecisionRow } from '../task.tables';

// 판단의 읽기 모양 (MCP decisions · decision_note의 답)

/** 판단 한 줄과 붙은 점수의 평균 (없으면 null) */
export type DecisionScoredRow = DecisionRow & { score: number | null };

export class DecisionView {
  constructor(private readonly row: Readonly<DecisionRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      /** delegate 맡기기 · approve Moda의 승인 · stop 요청 끝내기 · note 그 밖의 판단 */
      kind: r.kind,
      code: r.code,
      choice: r.choice,
      rejected: r.rejected,
      reason: r.reason,
      chatId: r.chat_id,
      taskId: r.task_id,
      at: r.created_at,
    };
  }
}

/** 지난 판단들과 그 점수 (최근 것부터) */
export class DecisionListView {
  constructor(private readonly rows: readonly DecisionScoredRow[]) {}

  toJSON() {
    return {
      decisions: this.rows.map((r) => ({ ...new DecisionView(r).toJSON(), score: r.score })),
    };
  }
}
