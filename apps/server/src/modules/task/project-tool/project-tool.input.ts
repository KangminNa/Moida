import { BaseRequest } from '../../platform';
import type { ToolBody } from './project-tool';
import { type ToolFile, ToolFiles } from './tool-files.policy';

/**
 * MCP tool_keep { name, summary, run, files: [{ path, text }] } (2026-12-10 맡기면 끝까지 B, 작업 토큰):
 * 칸 일(만들기 · 코드)의 에이전트가 만든 스크립트를 그 프로젝트의 도구로 남긴다. 뜻의 검사는 엔티티 · ToolFiles
 */
export class KeepToolInput extends BaseRequest {
  private constructor(
    readonly name: string,
    readonly body: ToolBody,
  ) {
    super();
  }

  static from(raw: unknown): KeepToolInput {
    return BaseRequest.read(raw, (f) => {
      const files: ToolFile[] = f.nestedList('files', ToolFiles.FILES_MAX).map((x) => ({
        path: x.text('path', ToolFiles.PATH_MAX).trim(),
        text: x.optionalText('text', ToolFiles.FILE_MAX) ?? '',
      }));
      return new KeepToolInput(f.text('name', 40).trim(), {
        description: f.text('summary', 300),
        run: f.text('run', 300),
        files: ToolFiles.parse(files),
      });
    });
  }
}

/** 콘솔의 도구 하나 (프로젝트 id · 도구 id) */
export class ProjectToolRef extends BaseRequest {
  private constructor(
    readonly projectId: string,
    readonly toolId: string,
  ) {
    super();
  }

  static from(projectId: string, toolId: string): ProjectToolRef {
    return BaseRequest.read(
      { projectId, toolId },
      (f) => new ProjectToolRef(f.uuid('projectId'), f.uuid('toolId')),
    );
  }
}

/** 콘솔의 도구 지우기 (본 version과 함께) */
export class RemoveToolInput extends BaseRequest {
  private constructor(
    readonly projectId: string,
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(projectId: string, toolId: string, raw: unknown): RemoveToolInput {
    return BaseRequest.read(
      { ...(raw as object), projectId, toolId },
      (f) => new RemoveToolInput(f.uuid('projectId'), f.uuid('toolId'), f.version()),
    );
  }
}
