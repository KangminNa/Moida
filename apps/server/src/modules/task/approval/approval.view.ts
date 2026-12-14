import type { ApprovalRow } from '../task.tables';

// 결재의 읽기 모양. 웹이 `import type`으로 가져온다 (객체설계 6장).
// 표의 칸 중 무엇을 내보내는지는 여기 한 곳에만 적는다.

/** 바뀔 칸 (설정 바꾸기의 payload.changes, 2026-11-15 C). 다른 결재는 null. 서버가 적은 값이라 모양만 맞춘다 */
function changesOf(payload: unknown) {
  const lines = (payload as { changes?: unknown } | null)?.changes;
  return Array.isArray(lines)
    ? (lines as {
        field: string;
        label?: string;
        before: unknown;
        after: unknown;
        grant: boolean;
      }[])
    : null;
}

/** 바꾸는 설정 (agent · goal · notice …, 2026-11-15 D). 설정 바꾸기가 아니면 null */
function settingOf(payload: unknown): string | null {
  const setting = (payload as { setting?: unknown } | null)?.setting;
  return typeof setting === 'string' ? setting : null;
}

/**
 * 확인 필요 판단 (L3, task.decision): 판단 한 줄 · 고른 안(추천안) · 다른 안 · 까닭 · 확인 필요의 까닭 · 대화 · 정해진 안.
 * 다른 결재는 null. 서버가 적은 값이라 모양만 맞춘다 (DecisionAsk.payload)
 */
function decisionOf(action: string, payload: unknown) {
  if (action !== 'task.decision' || payload === null || typeof payload !== 'object') return null;
  return payload as {
    text: string;
    chosen: string;
    alternatives: string[];
    why: string;
    confirm: string | null;
    chatId: string;
    picked?: string;
  };
}

/** 승인 카드의 네 줄 중 셋과 왜 (ApprovalBrief가 동작마다 틀로 만든다, 2026-12-14) */
export type ApprovalBriefLines = {
  what: string;
  onApprove: string;
  onReject: string;
  /** 요청한 쪽의 까닭. 기다리는 승인만 (정한 뒤의 메모는 결정한 사람의 말) */
  why: string | null;
};

/** 어떤 일 중인가: 승인을 올린 작업 · 그 맨 위 대화 · 대화의 프로젝트 (ApprovalQuery.whereOf가 읽는다) */
export type ApprovalWhere = {
  project: string | null;
  chatId: string | null;
  chat: string | null;
  task: string | null;
};

/** 결재 하나. 읽기와 쓰기가 같은 모양이다 */
export class ApprovalView {
  constructor(
    private readonly row: Readonly<ApprovalRow>,
    private readonly lines: ApprovalBriefLines,
    /** 결정의 답처럼 읽지 않고 만든 뷰는 null (화면은 다시 읽는다) */
    private readonly where: ApprovalWhere | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      taskId: r.task_id,
      agentId: r.agent_id,
      action: r.action,
      target: { kind: r.target_kind, id: r.target_id, version: r.target_version },
      status: r.status,
      decidedBy: r.decided_by,
      decidedAt: r.decided_at?.toISOString() ?? null,
      agentDecided: r.agent_decided,
      note: r.note,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      changes: changesOf(r.payload),
      setting: settingOf(r.payload),
      /** 답을 기다리는 기한 (L3). 지나면 서버가 정한 대로 한다 (판단은 추천안). 기한 없으면 null */
      expiresAt: r.expires_at?.toISOString() ?? null,
      decision: decisionOf(r.action, r.payload),
      /** 승인 뒤 실행 결과 (2026-12-07): 승인했는데 null이면 실행 중, done · failed(까닭은 outcomeError) */
      outcome: r.outcome,
      outcomeError: r.outcome_error,
      outcomeAt: r.outcome_at?.toISOString() ?? null,
      /** 승인 카드의 네 줄 (2026-12-14): 무엇을 · 승인하면/반려하면 · 어떤 일 중에(where) · 왜 */
      brief: { ...this.lines, where: this.where },
    };
  }
}

/** 결재 목록 한 쪽 */
export class ApprovalPageView {
  constructor(
    private readonly approvals: readonly ApprovalView[],
    /** 다음 쪽을 읽을 때 cursor로 보낸다. 마지막 쪽이면 null */
    private readonly next: string | null,
  ) {}

  toJSON() {
    return { approvals: this.approvals.map((a) => a.toJSON()), next: this.next };
  }
}

/** request_approval의 답 (MCP라 snake_case). 작업은 결재를 기다리므로 에이전트는 여기서 멈춘다 */
export class ApprovalRequestedView {
  constructor(private readonly row: Readonly<ApprovalRow>) {}

  toJSON() {
    return { approval_id: this.row.id, status: this.row.status };
  }
}

/** propose_setting의 답 (MCP라 snake_case): 결재와 바뀔 칸. 작업은 결재를 기다리므로 에이전트는 여기서 멈춘다 */
export class ApprovalProposedView {
  constructor(private readonly row: Readonly<ApprovalRow>) {}

  toJSON() {
    const r = this.row;
    return {
      approval_id: r.id,
      status: r.status,
      version: r.version,
      changes: changesOf(r.payload) ?? [],
      setting: settingOf(r.payload),
    };
  }
}
