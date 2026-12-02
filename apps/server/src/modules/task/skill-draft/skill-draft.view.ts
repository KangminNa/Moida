import type { SkillDraftRow } from '../task.tables';

// 에이전트가 제안한 스킬 바꾸기 (2026-11-28)의 응답: propose_skill의 답(MCP, snake_case), 스킬 메뉴의 제안 목록(콘솔, camelCase)

/** 제안 한 줄과 함께 읽는 칸: 그 일 · 에이전트, 일의 관리자 수정 요청 · 반려 수, 지금 판의 해시 */
export interface SkillDraftListRow extends SkillDraftRow {
  task_title: string;
  task_status: string;
  agent_name: string | null;
  agent_role: string | null;
  sent_back: number;
  active_hash: string | null;
}

/** 제안 하나 (MCP propose_skill의 답) */
export class SkillDraftView {
  constructor(
    private readonly row: Readonly<SkillDraftRow>,
    /** 관리자에게 보일 주의 (SkillRisks.warnings) */
    private readonly risks: readonly string[],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      draft_id: r.id,
      action: r.action,
      name: r.name,
      status: r.status,
      risks: [...this.risks],
      note: '관리자가 이 일이 끝난 뒤 스킬 메뉴에서 받아들이면 바뀐다. 그때까지 이 제안은 에이전트에게 실리지 않는다',
    };
  }
}

/** 스킬 메뉴의 제안 한 줄 */
export class SkillDraftItemView {
  constructor(
    private readonly row: Readonly<SkillDraftListRow>,
    private readonly risks: readonly string[],
    /** 제안한 뒤 그 스킬이 바뀌었는가 (받아들이면 409) */
    private readonly stale: boolean,
    /** 그 일의 역할 이름 */
    private readonly roleName: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      action: r.action,
      name: r.name,
      roles: [...r.roles],
      description: r.description,
      body: r.body,
      sourceUrl: r.source_url,
      isNew: r.base_hash === null,
      note: r.note,
      status: r.status,
      revision: r.revision,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
      task: {
        id: r.task_id,
        title: r.task_title,
        status: r.task_status,
        /** 관리자의 수정 요청 · 반려 없이 끝났다 (확인을 통과한 방법) */
        passed: r.task_status === 'done' && r.sent_back === 0,
      },
      agentName: r.agent_name,
      roleName: this.roleName,
      risks: [...this.risks],
      stale: this.stale,
    };
  }
}

export class SkillDraftListView {
  constructor(private readonly drafts: readonly SkillDraftItemView[]) {}

  toJSON() {
    return { drafts: this.drafts.map((d) => d.toJSON()) };
  }
}

/** 받아들이거나 버린 뒤 */
export class SkillDraftDecidedView {
  constructor(private readonly row: Readonly<SkillDraftRow>) {}

  toJSON() {
    const r = this.row;
    return { id: r.id, name: r.name, status: r.status, revision: r.revision, version: r.version };
  }
}
