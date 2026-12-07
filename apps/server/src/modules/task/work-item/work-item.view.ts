import type { WorkItemRow, WorkItemSpecRow } from '../task.tables';

// 일감의 읽기 모양 (docs/운영.md 13.3). 웹이 `import type`으로 가져온다.

/** 일감에 걸린 일의 수 (payload.work_item_id)와 설계서의 마지막 판 (P8, 없으면 0) */
export interface WorkItemTaskCounts {
  tasks: number;
  open_tasks: number;
  spec_revision: number;
}

/** 일감 하나에 걸린 일 (최근 것부터) */
export interface WorkItemTaskRow {
  id: string;
  title: string;
  status: string;
  agent_name: string | null;
  created_at: Date;
}

/** 일감 하나 (관리자) */
export class WorkItemView {
  constructor(
    private readonly row: Readonly<WorkItemRow>,
    private readonly counts: WorkItemTaskCounts = { tasks: 0, open_tasks: 0, spec_revision: 0 },
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      projectId: r.project_id,
      title: r.title,
      /** feature · bug · design · refactor · chore */
      kind: r.kind,
      /** waiting 시작 전 · active 진행 · review 확인 대기 · done 끝 · dropped 그만둠 */
      status: r.status ?? 'waiting',
      /** 지금 단계 (시작 전이면 null) */
      stage: r.stage ?? null,
      /** 정한 단계 목록 (비었으면 아직 정하지 않음: 일곱 단계 모두를 거친다) */
      stages: [...(r.stages ?? [])],
      /** 단계 목록을 정한 쪽: owner 관리자 · agent 에이전트 (아직 없으면 null) */
      stagesBy: r.stages_by ?? null,
      description: r.description ?? '',
      doneWhen: [...(r.done_when ?? [])],
      chatId: r.chat_id ?? null,
      issueUrl: r.issue_url ?? null,
      /** 시안 고르기 카드에서 고른 시안 결과물 (P4, 아직 없으면 null) */
      designOutputId: r.design_output_id ?? null,
      /** 이 일감을 가리키는 일 수 · 그중 끝나지 않은 것 */
      tasks: this.counts.tasks,
      openTasks: this.counts.open_tasks,
      /** 설계서의 마지막 판 (P8, 없으면 0) */
      specRevision: this.counts.spec_revision,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      closedAt: r.closed_at?.toISOString() ?? null,
      version: r.version ?? 1,
    };
  }
}

/** 프로젝트의 일감 목록 */
export class WorkItemListView {
  constructor(private readonly items: readonly WorkItemView[]) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}

/** 일감 하나와 그 일 (관리자의 상세) */
export class WorkItemDetailView {
  constructor(
    private readonly item: WorkItemView,
    private readonly tasks: readonly WorkItemTaskRow[],
  ) {}

  toJSON() {
    return {
      ...this.item.toJSON(),
      taskList: this.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        agentName: t.agent_name,
        createdAt: t.created_at.toISOString(),
      })),
    };
  }
}

/** MCP work_items · work_item의 줄 (snake_case) */
function toolLine(r: Readonly<WorkItemRow>, counts?: WorkItemTaskCounts) {
  return {
    id: r.id,
    project_id: r.project_id,
    title: r.title,
    kind: r.kind,
    status: r.status,
    stage: r.stage ?? null,
    stages: [...r.stages],
    ...(counts
      ? { tasks: counts.tasks, open_tasks: counts.open_tasks, spec_revision: counts.spec_revision }
      : {}),
    version: r.version,
  };
}

/** work_items의 답: 프로젝트의 열린 일감 */
export class ToolWorkItemsView {
  constructor(private readonly rows: readonly (Readonly<WorkItemRow> & WorkItemTaskCounts)[]) {}

  toJSON() {
    return { items: this.rows.map((r) => toolLine(r, r)) };
  }
}

/** work_item의 답: 하나의 설명 · 완료 조건까지 */
export class ToolWorkItemView {
  constructor(
    private readonly row: Readonly<WorkItemRow>,
    /** 마지막 설계서 판 (P8): work_item_spec의 base_revision으로 쓴다 */
    private readonly spec: Readonly<WorkItemSpecRow> | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      ...toolLine(r),
      stages_by: r.stages_by ?? null,
      description: r.description,
      done_when: [...r.done_when],
      issue_url: r.issue_url ?? null,
      chat_id: r.chat_id ?? null,
      /** 관리자가 고른 시안 (결과물 id): 개발 단계는 이 시안에서 출발한다 */
      design_output_id: r.design_output_id ?? null,
      /** 설계서 마지막 판 (없으면 null): 고치려면 그 revision을 base_revision으로 보낸다 */
      spec: this.spec === null ? null : specLine(this.spec),
    };
  }
}

/** work_item_advance의 답: 넘겼는지, 배포 단계라 승인을 올렸는지 */
export class WorkItemAdvancedView {
  constructor(
    private readonly row: Readonly<WorkItemRow>,
    /** 배포 승인 (넘겼으면 null) */
    private readonly approvalId: string | null,
  ) {}

  toJSON() {
    return {
      ...toolLine(this.row),
      moved: this.approvalId === null,
      /** 배포(ship)는 관리자 승인 뒤: 승인되면 서버가 단계를 넘긴다 */
      proposed_approval_id: this.approvalId,
    };
  }
}

/** get_settings work_items의 답 (배포 승인의 지금 값) */
export class WorkItemSettingsView {
  constructor(private readonly rows: readonly Readonly<WorkItemRow>[]) {}

  toJSON() {
    return { items: this.rows.map((r) => WorkItemSettingsView.line(r)) };
  }

  static line(r: Readonly<WorkItemRow>) {
    return { id: r.id, title: r.title, version: r.version, stage: r.stage ?? null };
  }
}

/** 설계서 판의 MCP 줄 (snake_case) */
function specLine(r: Readonly<WorkItemSpecRow>) {
  return { revision: r.revision, body: r.body, by: r.by, created_at: r.created_at.toISOString() };
}

/** 설계서 한 판 (관리자) */
export class WorkItemSpecView {
  constructor(private readonly row: Readonly<WorkItemSpecRow>) {}

  toJSON() {
    const r = this.row;
    return {
      revision: r.revision,
      body: r.body,
      /** owner 관리자 · agent Moda 에이전트 */
      by: r.by,
      taskId: r.task_id ?? null,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 일감의 설계서 판들 (최근 것부터 50개) */
export class WorkItemSpecListView {
  constructor(private readonly rows: readonly Readonly<WorkItemSpecRow>[]) {}

  toJSON() {
    return { specs: this.rows.map((r) => new WorkItemSpecView(r).toJSON()) };
  }
}

/** work_item_spec의 답: 쌓은 판, 관리자 판 위라 제안으로 올렸으면 revision null과 승인 id */
export class WorkItemSpecSavedView {
  constructor(
    private readonly workItemId: string,
    private readonly revision: number | null,
    private readonly approvalId: string | null,
  ) {}

  toJSON() {
    return {
      work_item_id: this.workItemId,
      revision: this.revision,
      proposed_approval_id: this.approvalId,
    };
  }
}

/** get_settings work_item_specs: 설정 바꾸기 제안의 지금 값 (본문은 앞 300자) */
export class WorkItemSpecSettingsView {
  constructor(
    private readonly rows: readonly (Readonly<WorkItemSpecRow> & { item_id: string })[],
  ) {}

  toJSON() {
    return {
      items: this.rows.map((r) => WorkItemSpecSettingsView.line(r.item_id, r.revision ? r : null)),
    };
  }

  static line(id: string, spec: Readonly<WorkItemSpecRow> | null) {
    return {
      id,
      version: spec?.revision ?? 0,
      body: spec?.body.slice(0, 300) ?? '',
    };
  }
}
