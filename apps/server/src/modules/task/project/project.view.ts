import type { ProjectRow } from '../task.tables';

// 프로젝트의 읽기 모양 (docs/운영.md 13.2). 웹이 `import type`으로 가져온다.

/** 명령 칸(jsonb)을 이름 → 한 줄로 */
function commandsOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return out;
  for (const [name, line] of Object.entries(value)) if (typeof line === 'string') out[name] = line;
  return out;
}

/** 프로젝트 하나 (관리자) */
export class ProjectView {
  constructor(private readonly row: Readonly<ProjectRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      /** repo 저장소 프로젝트 · app 앱 프로젝트(2026-12-05 S9에 앱과 함께 코드를 지웠다, 남은 줄) */
      kind: r.kind,
      name: r.name,
      slug: r.slug,
      description: r.description ?? '',
      /** 코드 플러그인의 저장소 id (없으면 null) */
      repoId: r.repo_id ?? null,
      /** 프로젝트 지도: 그 프로젝트의 대화에서 도는 일의 지시문에 실린다 */
      map: r.map ?? '',
      stack: [...(r.stack ?? [])],
      commands: commandsOf(r.commands),
      /** none 없음 · ci 저장소의 CI · moida_app Moida 앱 */
      deploy: r.deploy ?? 'none',
      /** 지도 · 스택 · 명령을 마지막으로 정한 쪽: owner 관리자가 손으로 · agent 에이전트 (아직 없으면 null) */
      mapBy: r.map_by ?? null,
      /** 저장소의 선언에서 읽은, 준비 · 빌드에 필요한 패키지 저장소 호스트 */
      hosts: [...(r.hosts ?? [])],
      /** 그중 작업 칸의 허용 목록에 없던 것 (배포 파일 egress/allow.txt에 더해야 닿는다) */
      hostsBlocked: [...(r.hosts_blocked ?? [])],
      /** Moida 고치기: 모인 오류를 Moda가 이 저장소에 PR로 고친다 (공간에 하나) */
      selfFix: r.self_fix ?? false,
      archivedAt: r.archived_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      version: r.version ?? 1,
    };
  }
}

/** 프로젝트 목록 */
export class ProjectListView {
  constructor(private readonly items: readonly ProjectView[]) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}

/** projects의 답 (MCP는 snake_case): 보관하지 않은 프로젝트의 머리 */
export class ToolProjectsView {
  constructor(private readonly rows: readonly Readonly<ProjectRow>[]) {}

  toJSON() {
    return {
      items: this.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        name: r.name,
        slug: r.slug,
        description: r.description,
        deploy: r.deploy,
        has_map: r.map !== '',
      })),
    };
  }
}

/** project의 답: 하나의 지도 · 스택 · 명령까지 */
export class ToolProjectView {
  constructor(private readonly row: Readonly<ProjectRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      slug: r.slug,
      description: r.description,
      repo_id: r.repo_id ?? null,
      map: r.map,
      stack: [...r.stack],
      commands: commandsOf(r.commands),
      deploy: r.deploy,
    };
  }
}

/** project_map_save의 답: 저장했는지, 관리자가 고친 것이라 제안으로 올렸는지 */
export class ProjectMapSavedView {
  constructor(
    private readonly id: string,
    private readonly version: number,
    /** 올린 제안 (승인 id). 바로 저장했으면 null */
    private readonly approvalId: string | null,
  ) {}

  toJSON() {
    return {
      project_id: this.id,
      version: this.version,
      saved: this.approvalId === null,
      /** 관리자가 손으로 고친 지도라 덮지 않고 승인을 기다린다 */
      proposed_approval_id: this.approvalId,
    };
  }
}

/** get_settings project_maps의 답: 프로젝트마다 지도와 함께 다루는 칸 */
export class ProjectMapSettingsView {
  constructor(private readonly rows: readonly Readonly<ProjectRow>[]) {}

  toJSON() {
    return { items: this.rows.map((r) => ProjectMapSettingsView.line(r)) };
  }

  static line(r: Readonly<ProjectRow>) {
    return {
      id: r.id,
      name: r.name,
      version: r.version,
      map: r.map ?? '',
      stack: [...(r.stack ?? [])],
      commands: commandsOf(r.commands),
      map_by: r.map_by ?? null,
    };
  }
}
