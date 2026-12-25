import { BaseRequest } from '../../platform';

// 훅 입력의 모양. 선언의 뜻(지점 · 명령 한 줄 · 규칙)은 HookRules.parse가 검사한다 (HookSet.replace).

/**
 * PUT /api/hooks (Moida 전체) · PUT /api/projects/:id/hooks { hooks, version }. version은 본 값 (처음이면 0).
 * projectId가 null이면 Moida 전체
 */
export class PutHooksInput extends BaseRequest {
  private constructor(
    readonly projectId: string | null,
    readonly version: number,
    readonly hooks: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  static from(projectId: string | null, raw: unknown): PutHooksInput {
    return BaseRequest.read(
      { ...(raw as object), ...(projectId ? { id: projectId } : {}) },
      (f) => {
        const id = projectId === null ? null : f.uuid('id');
        return new PutHooksInput(
          id,
          f.integer('version', 0, 2 ** 31 - 1),
          f.optionalRecord('hooks'),
        );
      },
    );
  }
}

/** repo_hooks_save { project_id, hooks }: 러너가 저장소의 .moida/hooks.json을 읽어 알린다 (없으면 빈 객체로 비운다) */
export class SaveRepoHooksInput extends BaseRequest {
  private constructor(
    readonly projectId: string,
    readonly hooks: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  static from(raw: unknown): SaveRepoHooksInput {
    return BaseRequest.read(
      raw,
      (f) => new SaveRepoHooksInput(f.uuid('project_id'), f.optionalRecord('hooks')),
    );
  }
}

/** POST /api/projects/:id/hooks/release { version }: 저장소 파일에서 빠진 규칙을 이제 지키지 않는다 */
export class ReleaseHooksInput extends BaseRequest {
  private constructor(
    readonly projectId: string,
    readonly version: number,
  ) {
    super();
  }

  static from(projectId: string, raw: unknown): ReleaseHooksInput {
    return BaseRequest.read(
      { ...(raw as object), id: projectId },
      (f) => new ReleaseHooksInput(f.uuid('id'), f.integer('version', 1, 2 ** 31 - 1)),
    );
  }
}

/** GET /api/projects/:id/hooks */
export class HookProjectInput extends BaseRequest {
  private constructor(readonly projectId: string) {
    super();
  }

  static from(projectId: string): HookProjectInput {
    return BaseRequest.read({ id: projectId }, (f) => new HookProjectInput(f.uuid('id')));
  }
}
