import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { ProjectRow } from '../task.tables';
import { Project, type ProjectMapChanges } from './project';

// 프로젝트 입력의 모양. 뜻(주소 형식 · 명령 이름 등)은 Project의 RULES가 검사한다.

/** 관리자가 정하는 칸. 칸 하나에 한 줄이다. 보내지 않은 칸은 그대로 */
const COLUMNS: ColumnReaders<ProjectRow> = {
  name: (f, n) => f.optionalText(n, Project.NAME_MAX) ?? undefined,
  slug: (f, n) => f.optionalText(n, Project.SLUG_MAX) ?? undefined,
  description: (f, n) => f.optionalText(n, Project.DESCRIPTION_MAX) ?? '',
  /** null · ""은 저장소 떼기 */
  repo_id: (f, n) => (f.optionalText(n, 36) === null ? null : f.uuid(n)),
  map: (f, n) => f.optionalText(n, Project.MAP_MAX) ?? '',
  stack: (f, n) => f.optionalTextList(n, Project.STACK_MAX, Project.STACK_ITEM_MAX) ?? [],
  commands: (f, n) => Object.fromEntries(f.textMap(n, Project.COMMAND_MAX)),
  deploy: (f, n) => f.text(n, 20),
};

/** POST /api/projects { requestId, name, slug, description?, repoId?, map?, stack?, commands?, deploy? }. 같은 requestId는 처음 만든 것 */
export class CreateProjectInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fields: Partial<Unchecked<ProjectRow>>,
  ) {
    super();
  }

  static from(raw: unknown): CreateProjectInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateProjectInput(f.uuid('requestId'), {
          ...f.columns(COLUMNS),
          name: f.text('name', Project.NAME_MAX),
          slug: f.text('slug', Project.SLUG_MAX),
        }),
    );
  }
}

/** PATCH /api/projects/:id. 본 version을 함께 보낸다 (낙관적 잠금) */
export class UpdateProjectInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<ProjectRow>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateProjectInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new UpdateProjectInput(f.uuid('id'), f.version(), f.columns(COLUMNS)),
    );
  }
}

/** POST /api/projects/:id/map { requestId }: 지도 만들기를 맡긴다. 같은 requestId는 한 번 */
export class RequestProjectMapInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly requestId: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): RequestProjectMapInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new RequestProjectMapInput(f.uuid('id'), f.uuid('requestId')),
    );
  }
}

/**
 * MCP project_map_save { project_id, map?, stack?, commands?, hosts?, hosts_blocked?, detected? } (작업 토큰).
 * detected: 러너가 저장소의 선언에서 읽은 값 (빈 칸만 채운다, 지도는 받지 않는다)
 */
export class SaveProjectMapInput extends BaseRequest {
  private constructor(
    readonly projectId: string,
    readonly detected: boolean,
    readonly changes: ProjectMapChanges,
    readonly hosts: readonly string[] | undefined,
    readonly hostsBlocked: readonly string[] | undefined,
  ) {
    super();
  }

  static from(raw: unknown): SaveProjectMapInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(raw, (f) => {
      const detected = body.detected === true;
      const hosts = (name: string) =>
        body[name] === undefined
          ? undefined
          : (f.optionalTextList(name, Project.HOSTS_MAX, 253) ?? []);
      return new SaveProjectMapInput(
        f.uuid('project_id'),
        detected,
        {
          ...(body.map === undefined || detected
            ? {}
            : { map: f.optionalText('map', Project.MAP_MAX) ?? '' }),
          ...(body.stack === undefined
            ? {}
            : {
                stack: f.optionalTextList('stack', Project.STACK_MAX, Project.STACK_ITEM_MAX) ?? [],
              }),
          ...(body.commands === undefined
            ? {}
            : { commands: Object.fromEntries(f.textMap('commands', Project.COMMAND_MAX)) }),
        },
        hosts('hosts'),
        hosts('hosts_blocked'),
      );
    });
  }
}

/** GET /api/projects/:id · MCP project { id } */
export class ProjectIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(raw: unknown): ProjectIdInput {
    return BaseRequest.read(raw, (f) => new ProjectIdInput(f.uuid('id')));
  }
}

/** app.app.changed의 내용: 앱 프로젝트를 맞춘다. 이름 · 주소가 없는 옛 이벤트는 null */
export class AppChangedInput extends BaseRequest {
  private constructor(
    readonly appId: string,
    readonly name: string | null,
    readonly slug: string | null,
    readonly deleted: boolean,
  ) {
    super();
  }

  static from(raw: unknown): AppChangedInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      raw,
      (f) =>
        new AppChangedInput(
          f.uuid('appId'),
          f.optionalText('name', 200),
          f.optionalText('slug', Project.SLUG_MAX),
          body.deleted === true,
        ),
    );
  }
}
