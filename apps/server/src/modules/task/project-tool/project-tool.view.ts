import type { ProjectToolRow } from '../task.tables';

/** 도구의 파일 목록 (경로 · 바이트) */
function filesOf(files: unknown) {
  return Object.entries((files ?? {}) as Record<string, string>).map(([path, text]) => ({
    path,
    size: Buffer.byteLength(text, 'utf8'),
  }));
}

// 프로젝트 도구 (2026-12-10 맡기면 끝까지 B). 콘솔은 camelCase, MCP · 일은 snake_case

/** 콘솔 목록의 한 줄: 파일은 경로 · 크기만 */
export class ProjectToolView {
  constructor(private readonly r: ProjectToolRow) {}

  toJSON() {
    const r = this.r;
    return {
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      description: r.description,
      run: r.run,
      revision: r.revision,
      files: filesOf(r.files),
      madeByTask: r.made_by_task,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

/** 콘솔의 도구 하나: 파일의 글까지 (관리자가 무엇을 도는지 본다) */
export class ProjectToolDetailView {
  constructor(private readonly r: ProjectToolRow) {}

  toJSON() {
    return {
      ...new ProjectToolView(this.r).toJSON(),
      texts: Object.entries((this.r.files ?? {}) as Record<string, string>).map(([path, text]) => ({
        path,
        text,
      })),
    };
  }
}

export class ProjectToolListView {
  constructor(private readonly rows: readonly ProjectToolRow[]) {}

  toJSON() {
    return { tools: this.rows.map((r) => new ProjectToolView(r).toJSON()) };
  }
}

/** MCP tool_keep의 답: 내용이 같아 판이 늘지 않았으면 changed false */
export class ToolKeptView {
  constructor(
    private readonly r: ProjectToolRow,
    private readonly changed: boolean,
  ) {}

  toJSON() {
    return {
      tool_id: this.r.id,
      name: this.r.name,
      revision: this.r.revision,
      changed: this.changed,
      run: this.r.run,
    };
  }
}

/** next_jobs의 project_tools (러너가 틀 project-tools로 그린다). 파일은 칸 일(만들기 · 코드)에만 싣는다 */
export class JobProjectToolsView {
  constructor(
    private readonly rows: readonly ProjectToolRow[],
    private readonly withFiles: boolean,
  ) {}

  toJSON() {
    return this.rows.map((r) => ({
      name: r.name,
      description: r.description,
      run: r.run,
      revision: r.revision,
      files: this.withFiles ? ((r.files ?? {}) as Record<string, string>) : null,
    }));
  }
}
