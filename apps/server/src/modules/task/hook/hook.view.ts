import type { HookBlockRow, HookSetRow } from '../task.tables';

/** 선언 한 벌의 네 지점 (없는 지점은 빈 값으로) */
function pointsOf(hooks: unknown) {
  const h = (typeof hooks === 'object' && hooks !== null ? hooks : {}) as Record<string, unknown>;
  const start = (h.on_start ?? {}) as { note?: string; run?: string[] };
  return {
    on_start: { note: start.note ?? '', run: [...(start.run ?? [])] },
    before_tool: [...((h.before_tool as unknown[] | undefined) ?? [])],
    after_change: [...((h.after_change as string[] | undefined) ?? [])],
    before_finish: [...((h.before_finish as string[] | undefined) ?? [])],
  };
}

/** 훅 한 벌 (관리자 · 저장 결과) */
export class HookSetView {
  constructor(private readonly row: Readonly<HookSetRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      source: r.source,
      project_id: r.project_id,
      hooks: pointsOf(r.hooks),
      // 저장소 파일에서 빠졌지만 관리자가 빼기 전까지 지키는 규칙
      held: [...(((r.hooks ?? {}) as { held?: unknown[] }).held ?? [])],
      version: r.version,
      updated_at: r.updated_at.toISOString(),
    };
  }
}

/** before_tool이 막거나 승인을 올린 한 줄 */
export class HookBlockView {
  constructor(private readonly row: Readonly<HookBlockRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      task_id: r.task_id,
      tool: r.tool,
      action: r.action,
      source: r.source,
      reason: r.reason,
      created_at: r.created_at.toISOString(),
    };
  }
}

/**
 * 프로젝트 화면의 훅 칸 (관리자): 출처마다 한 벌(Moida 전체 · 프로젝트 · 저장소 파일, 없으면 null)과 최근 막힘.
 * 저장소 설정의 setup · checks와 프로젝트 commands도 on_start · before_finish로 도는 것을 함께 보인다 (칸은 그대로)
 */
export class HookPanelView {
  constructor(
    private readonly sets: readonly Readonly<HookSetRow>[],
    private readonly blocks: readonly Readonly<HookBlockRow>[],
    private readonly commands: Readonly<Record<string, string>>,
  ) {}

  toJSON() {
    const of = (source: HookSetRow['source']) => {
      const row = this.sets.find((s) => s.source === source);
      return row ? new HookSetView(row).toJSON() : null;
    };
    const { setup, ...rest } = this.commands;
    return {
      moida: of('moida'),
      project: of('project'),
      repo: of('repo'),
      from_commands: {
        on_start: setup ? [setup] : [],
        before_finish: ['typecheck', 'lint', 'test', 'build'].flatMap((n) =>
          rest[n] ? [rest[n]] : [],
        ),
      },
      blocks: this.blocks.map((b) => new HookBlockView(b).toJSON()),
    };
  }
}

/** Moida 전체 훅 (관리자, 설정 › 훅). 아직 없으면 빈 선언 */
export class MoidaHooksView {
  constructor(private readonly row: Readonly<HookSetRow> | null) {}

  toJSON() {
    return {
      hooks: pointsOf(this.row?.hooks ?? {}),
      version: this.row?.version ?? 0,
      updated_at: this.row?.updated_at.toISOString() ?? null,
    };
  }
}

/** get_settings hook_sets: Moida 전체(target_name moida)와 프로젝트마다(target_name = 프로젝트 id)의 지금 선언 */
export class HookSettingsView {
  constructor(
    private readonly rows: readonly {
      target: string;
      name: string;
      hooks: unknown;
    }[],
  ) {}

  toJSON() {
    return { items: this.rows.map((r) => HookSettingsView.line(r.target, r.name, r.hooks)) };
  }

  static line(target: string, name: string, hooks: unknown) {
    return { target_name: target, name, ...pointsOf(hooks) };
  }
}

/** 일에 싣는 훅 (next_jobs의 hooks, 러너가 돌린다): Moida 전체 → 프로젝트 순으로 이어 붙이고 출처를 단다 */
export class JobHooksView {
  constructor(private readonly sets: readonly Pick<HookSetRow, 'source' | 'hooks'>[]) {}

  toJSON() {
    const lines = (pick: (h: ReturnType<typeof pointsOf>) => readonly string[]) =>
      this.sets.flatMap((s) => pick(pointsOf(s.hooks)).map((line) => ({ source: s.source, line })));
    const notes = this.sets.flatMap((s) => {
      const note = pointsOf(s.hooks).on_start.note;
      return note ? [{ source: s.source, text: note }] : [];
    });
    return {
      notes,
      on_start: lines((h) => h.on_start.run),
      after_change: lines((h) => h.after_change),
      before_finish: lines((h) => h.before_finish),
    };
  }
}
