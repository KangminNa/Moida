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
      /** repo 저장소 프로젝트 · app 앱 프로젝트 */
      kind: r.kind,
      name: r.name,
      slug: r.slug,
      description: r.description ?? '',
      /** 코드 플러그인의 저장소 id (없으면 null) */
      repoId: r.repo_id ?? null,
      /** 앱 프로젝트의 앱 id */
      appId: r.app_id ?? null,
      /** 프로젝트 지도: 그 프로젝트의 대화에서 도는 일의 지시문에 실린다 */
      map: r.map ?? '',
      stack: [...(r.stack ?? [])],
      commands: commandsOf(r.commands),
      /** none 없음 · ci 저장소의 CI · moida_app Moida 앱 */
      deploy: r.deploy ?? 'none',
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
      app_id: r.app_id ?? null,
      map: r.map,
      stack: [...r.stack],
      commands: commandsOf(r.commands),
      deploy: r.deploy,
    };
  }
}
