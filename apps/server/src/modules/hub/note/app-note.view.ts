import type { AppNoteQueueRow, AppNoteRevisionRow, AppNoteRow } from '../hub.tables';

// 앱별 사용법의 읽기 모양 (V3b 2026-12-22, docs/허브.md 5r장)

/** 화면을 본 횟수와 걸린 시간의 평균: 사용법을 보고 한 일과 없이 한 일 (해낸 것만) */
export interface AppNoteEffect {
  readonly with_runs: number;
  readonly with_turns: number | null;
  readonly with_ms: number | null;
  readonly without_runs: number;
  readonly without_turns: number | null;
  readonly without_ms: number | null;
}

/** 사용법 하나와 지금 판의 글 */
export type AppNoteLine = Readonly<AppNoteRow> &
  AppNoteEffect & {
    readonly lines: readonly string[];
    readonly by: AppNoteRevisionRow['by'];
    /** 지금 판보다 뒤에 쌓인 판 수 (고정한 동안 쌓인 것) */
    readonly newer: number;
  };

export class AppNoteView {
  constructor(private readonly line: AppNoteLine) {}

  toJSON() {
    const r = this.line;
    // AppNote.shaky · usable과 같은 셈 (읽기 모양은 엔티티를 부르지 않는다. 웹이 이 파일의 타입만 쓴다)
    const shaky = [...r.recent].filter((c) => c === 'x').length >= 3;
    const effect = (runs: number, turns: number | null, ms: number | null) =>
      runs === 0 || turns === null || ms === null ? null : { runs, turns, ms };
    return {
      id: r.id,
      /** windows · macos · linux. 사이트면 null */
      os: r.os === '' ? null : r.os,
      app: r.app || null,
      site: r.site || null,
      revision: r.revision,
      lines: r.lines,
      by: r.by,
      newer: r.newer,
      uses: r.uses,
      fails: r.fails,
      /** 최근 다섯 번 가운데 셋 이상 실패 */
      shaky,
      disabled: r.disabled,
      pinned: r.pinned,
      /** 지금 컴퓨터에 보내는가 */
      live: !r.disabled && (r.pinned || !shaky),
      /** 해낸 일의 평균 (없으면 null) */
      withNote: effect(r.with_runs, r.with_turns, r.with_ms),
      withoutNote: effect(r.without_runs, r.without_turns, r.without_ms),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

export class AppNoteListView {
  constructor(private readonly lines: readonly AppNoteLine[]) {}

  toJSON() {
    return { notes: this.lines.map((l) => new AppNoteView(l).toJSON()) };
  }
}

export class AppNoteRevisionsView {
  constructor(private readonly rows: readonly Readonly<AppNoteRevisionRow>[]) {}

  toJSON() {
    return {
      revisions: this.rows.map((r) => ({
        revision: r.revision,
        lines: r.lines,
        by: r.by,
        note: r.note,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}

/** 컴퓨터에 내려보내는 사용법 (down 메시지 notes) */
export class HubNotesView {
  constructor(
    readonly version: string,
    private readonly lines: readonly AppNoteLine[],
  ) {}

  toJSON() {
    return {
      version: this.version,
      notes: this.lines.map((l) => ({
        app: l.app,
        site: l.site,
        revision: l.revision,
        lines: l.lines,
      })),
    };
  }
}

/** 그 자리에 지금 있는 기능 카드 (V5c). 사람이 끈 것은 이름만 준다 */
export interface TakenFeature {
  readonly name: string;
  readonly disabled: boolean;
  readonly when: string;
  readonly steps: readonly string[];
  readonly done: string;
}

/** 큐에서 꺼낸 것 하나 (hub_note_take). ask는 모델에 그대로 넘기는 JSON 글 */
export class AppNoteTakeView {
  constructor(
    private readonly item: Readonly<AppNoteQueueRow> | null,
    private readonly now: { readonly lines: readonly string[] } | null = null,
    private readonly features: readonly TakenFeature[] = [],
    /** 맡긴 일. 기록이 아직 오지 않았으면 null */
    private readonly goal: string | null = null,
  ) {}

  toJSON() {
    const r = this.item;
    if (!r) return { item: null };
    const ask = {
      place: r.site ? { site: r.site } : { app: r.app, os: r.os },
      kind: r.kind,
      goal: this.goal,
      note: this.now?.lines ?? [],
      features: this.features
        .filter((f) => !f.disabled)
        .map(({ name, when, steps, done }) => ({ name, when, steps, done })),
      off: this.features.filter((f) => f.disabled).map((f) => f.name),
      used: r.feature || null,
      turns: r.turns,
      trail: r.trail,
    };
    return { item: { id: r.id, kind: r.kind, ask: JSON.stringify(ask) } };
  }
}

export class AppNoteAnswerView {
  constructor(
    readonly state: 'done' | 'skipped',
    private readonly note: string,
    private readonly revision: number | null,
    private readonly features: readonly string[],
  ) {}

  toJSON() {
    return {
      state: this.state,
      note: this.note,
      revision: this.revision,
      features: this.features,
    };
  }
}
