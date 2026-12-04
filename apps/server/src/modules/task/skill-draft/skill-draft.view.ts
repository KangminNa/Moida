import type { SkillDraftRow } from '../task.tables';

// 에이전트가 제안한 스킬 바꾸기 (2026-11-28)의 응답: propose_skill의 답(MCP, snake_case), 스킬 메뉴의 제안 목록(콘솔, camelCase)

/** 제안 한 줄과 함께 읽는 칸: 그 일 · 에이전트, 일의 관리자 수정 요청 · 반려 수, 지금 판의 해시 (가져온 제안은 일이 없다) */
export interface SkillDraftListRow extends SkillDraftRow {
  task_title: string | null;
  task_status: string | null;
  agent_name: string | null;
  agent_role: string | null;
  sent_back: number;
  active_hash: string | null;
  active_note: string | null;
}

/** 제안 하나 (MCP propose_skill의 답, 관리자의 바깥 스킬 가져오기 POST api/skill-drafts/import의 답) */
export class SkillDraftView {
  /** 에이전트의 제안: 그 일이 끝나면 서버가 검사한다 */
  private static readonly AGENT_NOTE =
    '이 일이 끝나면 서버가 검사한다: 새 스킬은 바로 더하고, 있는 스킬의 새 버전은 일의 일부에 시범으로 써서 지금 버전보다 나쁘지 않으면 반영한다. 위험 문구 · 바깥 출처 · 관리자가 쓴 버전을 바꾸는 것 · 내리기는 관리자가 받아들여야 바뀐다';
  /** 가져온 스킬 (일 없음, 화면에 보이는 문구): 시범 없이 관리자가 받아들여야 쓰인다 */
  private static readonly IMPORT_NOTE =
    '바깥에서 가져온 스킬이에요. 주의 문구를 확인하고 받아들이면 새 버전으로 쓰여요';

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
      note:
        r.task_id === null && r.source_url !== null
          ? SkillDraftView.IMPORT_NOTE
          : SkillDraftView.AGENT_NOTE,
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
    /** 시범 없이 관리자가 정해야 하는 까닭 (SkillPilot.ownerNeeded). null이면 그 일이 끝나면 시범으로 간다 */
    private readonly ownerReason: string | null,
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
      /** 제안한 일. 관리자가 바깥에서 가져온 제안(P7)이면 null */
      task:
        r.task_id === null
          ? null
          : {
              id: r.task_id,
              title: r.task_title ?? '',
              status: r.task_status ?? '',
              /** 관리자의 수정 요청 · 반려 없이 끝났다 (확인을 통과한 방법) */
              passed: r.task_status === 'done' && r.sent_back === 0,
            },
      agentName: r.agent_name,
      roleName: this.roleName,
      risks: [...this.risks],
      stale: this.stale,
      ownerReason: this.ownerReason,
    };
  }
}

export class SkillDraftListView {
  constructor(
    /** 시범 규칙: 시범 버전으로 도는 일의 몫(%) · 견줄 일이 모이지 않으면 거두는 날 수 */
    private readonly pilot: { share: number; daysMax: number },
    private readonly drafts: readonly SkillDraftItemView[],
  ) {}

  toJSON() {
    return { pilot: this.pilot, drafts: this.drafts.map((d) => d.toJSON()) };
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
