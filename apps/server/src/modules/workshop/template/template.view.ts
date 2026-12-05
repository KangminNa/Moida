import type { TemplateProposalRow, TemplateRow, TemplateVersionRow } from '../workshop.tables';

// 템플릿의 응답 모양 (작업장 W4a, docs/작업장.md 15.1). 콘솔(관리자) · 에이전트의 일 · 도구가 보는 칸이 달라 나눈다

/** 버전 하나의 내용 (콘솔 · 도구) */
export class TemplateVersionView {
  constructor(private readonly v: Readonly<TemplateVersionRow>) {}

  toJSON() {
    const v = this.v;
    return {
      id: v.id,
      n: v.n,
      guide: v.guide,
      rules: v.rules,
      html: v.html,
      css: v.css,
      width: v.width,
      height: v.height,
      byKind: v.by_kind,
      proposalId: v.proposal_id,
      note: v.note,
      createdAt: v.created_at.toISOString(),
    };
  }
}

/** 템플릿 한 줄 (목록 · 쓰기의 응답): 마지막 버전의 내용과 기다리는 제안 수 */
export class TemplateLineView {
  constructor(
    private readonly row: Readonly<TemplateRow>,
    private readonly latest: Readonly<TemplateVersionRow> | null,
    private readonly pending: number,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      projectId: r.project_id,
      lastN: r.last_n,
      archivedAt: r.archived_at?.toISOString() ?? null,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      latest: this.latest ? new TemplateVersionView(this.latest).toJSON() : null,
      pendingProposals: this.pending,
    };
  }
}

export class TemplateListView {
  constructor(private readonly lines: readonly TemplateLineView[]) {}

  toJSON() {
    return { templates: this.lines.map((l) => l.toJSON()) };
  }
}

/** 회고의 제안 하나 (콘솔) */
export class TemplateProposalView {
  constructor(
    private readonly p: Readonly<TemplateProposalRow>,
    private readonly roomName: string | null,
  ) {}

  toJSON() {
    const p = this.p;
    return {
      id: p.id,
      templateId: p.template_id,
      roomId: p.room_id,
      roomName: this.roomName,
      baseN: p.base_n,
      guide: p.guide,
      rules: p.rules,
      reason: p.reason,
      state: p.state,
      decidedAt: p.decided_at?.toISOString() ?? null,
      version: p.version,
      createdAt: p.created_at.toISOString(),
    };
  }
}

/** 템플릿 하나 (콘솔): 버전들(최근 것부터)과 제안들 */
export class TemplateDetailView {
  constructor(
    private readonly line: TemplateLineView,
    private readonly versions: readonly TemplateVersionView[],
    private readonly proposals: readonly TemplateProposalView[],
    /** 마지막 버전의 슬롯 (카드뉴스, W4b) */
    private readonly slots: readonly SlotLine[],
  ) {}

  toJSON() {
    return {
      ...this.line.toJSON(),
      slots: this.slots,
      versions: this.versions.map((v) => v.toJSON()),
      proposals: this.proposals.map((p) => p.toJSON()),
    };
  }
}

/** 작업이 고른 템플릿 (콘솔 작업 화면) */
export class RoomTemplatesView {
  constructor(
    private readonly picked: readonly TemplateLineView[],
    private readonly max: number,
  ) {}

  toJSON() {
    return { templates: this.picked.map((l) => l.toJSON()), max: this.max };
  }
}

/** 일의 지시문에 싣는 템플릿 (next_jobs의 room.templates): html · css는 빼고 room_template으로 읽는다 */
export class TemplateJobLineView {
  constructor(
    private readonly row: Readonly<TemplateRow>,
    private readonly v: Readonly<TemplateVersionRow>,
  ) {}

  toJSON() {
    return {
      id: this.row.id,
      kind: this.row.kind,
      name: this.row.name,
      n: this.v.n,
      guide: this.v.guide,
      rules: this.v.rules,
    };
  }
}

/** 슬롯 하나 (카드뉴스, W4b) */
interface SlotLine {
  readonly name: string;
  readonly type: 'text' | 'image';
}

/** room_template 도구: 마지막 버전 전체 */
export class TemplateToolView {
  constructor(
    private readonly row: Readonly<TemplateRow>,
    private readonly v: Readonly<TemplateVersionRow>,
    /** 카드뉴스의 슬롯 (W4b) */
    private readonly slots: readonly SlotLine[],
  ) {}

  toJSON() {
    const v = this.v;
    return {
      id: this.row.id,
      kind: this.row.kind,
      name: this.row.name,
      n: v.n,
      guide: v.guide,
      rules: v.rules,
      html: v.html,
      css: v.css,
      width: v.width,
      height: v.height,
      slots: this.slots,
    };
  }
}

/**
 * 카드뉴스를 찍을 때 고를 템플릿 (W4b, GET api/rooms/:id/card-templates): 그 작업에서 쓸 수 있는 카드뉴스 템플릿의 마지막 버전.
 * picked는 작업이 고른 것 (에이전트는 이것만 쓴다)
 */
export class CardTemplatesView {
  constructor(
    private readonly lines: readonly {
      row: Readonly<TemplateRow>;
      v: Readonly<Pick<TemplateVersionRow, 'n' | 'guide' | 'width' | 'height'>>;
      picked: boolean;
      slots: readonly SlotLine[];
    }[],
  ) {}

  toJSON() {
    return {
      templates: this.lines.map((l) => ({
        id: l.row.id,
        name: l.row.name,
        n: l.v.n,
        guide: l.v.guide,
        width: l.v.width,
        height: l.v.height,
        picked: l.picked,
        slots: l.slots,
      })),
    };
  }
}

/** template_propose 도구의 결과 */
export class TemplateProposeView {
  constructor(private readonly id: string) {}

  toJSON() {
    return { proposal_id: this.id, state: 'pending' };
  }
}
