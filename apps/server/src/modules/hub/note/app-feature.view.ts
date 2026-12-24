import type { AppFeatureRevisionRow, AppFeatureRow } from '../hub.tables';

// 기능 카드의 읽기 모양 (V5c 2026-12-24, docs/허브.md 5z-2장)

/** 카드 하나와 지금 판의 글 */
export type AppFeatureLine = Readonly<AppFeatureRow> &
  Readonly<Pick<AppFeatureRevisionRow, 'use_when' | 'steps' | 'done_when' | 'by'>> & {
    /** 지금 판보다 뒤에 쌓인 판 수 (고정한 동안 쌓인 것) */
    readonly newer: number;
  };

/** 판 하나와 그것을 배운 일 (hub.scripts, 기록이 없으면 null) */
export type AppFeatureRevisionLine = Readonly<AppFeatureRevisionRow> & {
  readonly goal: string | null;
  readonly task_id: string | null;
};

export class AppFeatureView {
  constructor(private readonly line: AppFeatureLine) {}

  toJSON() {
    const r = this.line;
    // AppNote.shaky · usable과 같은 셈 (웹이 이 파일의 타입만 쓴다)
    const shaky = [...r.recent].filter((c) => c === 'x').length >= 3;
    return {
      id: r.id,
      os: r.os === '' ? null : r.os,
      app: r.app || null,
      site: r.site || null,
      name: r.name,
      revision: r.revision,
      when: r.use_when,
      steps: r.steps,
      done: r.done_when,
      by: r.by,
      newer: r.newer,
      uses: r.uses,
      fails: r.fails,
      shaky,
      disabled: r.disabled,
      pinned: r.pinned,
      /** 지금 컴퓨터에 보내는가 */
      live: !r.disabled && (r.pinned || !shaky),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

export class AppFeatureListView {
  constructor(private readonly lines: readonly AppFeatureLine[]) {}

  toJSON() {
    return { features: this.lines.map((l) => new AppFeatureView(l).toJSON()) };
  }
}

export class AppFeatureRevisionsView {
  constructor(private readonly rows: readonly AppFeatureRevisionLine[]) {}

  toJSON() {
    return {
      revisions: this.rows.map((r) => ({
        revision: r.revision,
        when: r.use_when,
        steps: r.steps,
        done: r.done_when,
        by: r.by,
        note: r.note,
        /** 배운 일 */
        from: r.goal === null ? null : { goal: r.goal, taskId: r.task_id },
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}

/** 컴퓨터에 내려보내는 카드 (down 메시지 features) */
export class HubFeaturesView {
  constructor(
    readonly version: string,
    private readonly lines: readonly AppFeatureLine[],
  ) {}

  toJSON() {
    return {
      version: this.version,
      features: this.lines.map((l) => ({
        app: l.app,
        site: l.site,
        name: l.name,
        revision: l.revision,
        when: l.use_when,
        steps: l.steps,
        done: l.done_when,
      })),
    };
  }
}
