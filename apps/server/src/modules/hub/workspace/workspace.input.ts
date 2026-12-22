import { BaseRequest } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { WorkspaceReport } from './workspace';
import type { RepoState } from './workspace.view';

/** GET /api/hubs/:id/repo?path= */
export class RepoLookInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly path: string,
  ) {
    super();
  }

  static from(id: string, query: unknown): RepoLookInput {
    return BaseRequest.read(
      { ...(query as object), id },
      (f) => new RepoLookInput(f.uuid('id'), f.text('path', 500)),
    );
  }
}

/** 경로의 사본 id 하나, 지우기면 confirm (저장소가 무시하는 파일도 함께 지운다) */
export class WorkspaceIdInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly confirm: boolean,
  ) {
    super();
  }

  static from(id: string, raw: unknown = null): WorkspaceIdInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      { ...body, id },
      (f) =>
        new WorkspaceIdInput(
          f.uuid('id'),
          body.confirm === undefined ? false : f.boolean('confirm'),
        ),
    );
  }
}

/** 앱의 workspace.state { workspaceId, re, state, path, base, error, refused }. refused면 지우지 않았다 (state는 ready) */
export class WorkspaceStateInput extends BaseRequest {
  static readonly STATES = ['ready', 'failed', 'removed'] as const;
  static readonly REFUSED: readonly string[] = [
    'dirty',
    'copied_changed',
    'leftover',
    'detached',
    'in_use',
  ];

  private constructor(
    readonly workspaceId: string,
    /** 답하는 서버 메시지의 id */
    readonly re: string | null,
    readonly report: WorkspaceReport,
    readonly refused: {
      readonly code: string;
      readonly files: readonly string[];
      readonly count: number;
    } | null,
  ) {
    super();
  }

  static from(raw: unknown): WorkspaceStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, [
        'workspaceId',
        're',
        'state',
        'path',
        'base',
        'error',
        'refused',
      ]);
      const body = (raw ?? {}) as Record<string, unknown>;
      const given = f.text('state', 20);
      const state = WorkspaceStateInput.STATES.find((s) => s === given);
      if (!state) f.reject('state', `${WorkspaceStateInput.STATES.join(' · ')} 중 하나여야 해요`);
      const path = f.optionalText('path', 600);
      const base = f.optionalText('base', 64);
      if (base !== null && !/^[0-9a-f]{40,64}$/.test(base)) f.reject('base', '커밋 id여야 해요');
      if (state === 'ready' && (path === null || base === null))
        f.reject('path', '준비된 사본은 path · base가 있어야 해요');
      const no = body.refused === undefined || body.refused === null ? null : f.nested('refused');
      const code = no?.text('code', 20) ?? '';
      if (no && !WorkspaceStateInput.REFUSED.includes(code))
        f.reject('refused', '모르는 까닭이에요');
      return new WorkspaceStateInput(
        f.uuid('workspaceId'),
        body.re === undefined || body.re === null ? null : f.uuid('re'),
        { state: state ?? 'failed', path, base, error: f.optionalText('error', 500) },
        no && {
          code,
          files: no.optionalTextList('files', 10, 300) ?? [],
          count: no.integer('count', 0, 10_000_000),
        },
      );
    });
  }
}

/** 앱의 repo.state { re, git, reason, branch, branches, changed, ahead } */
export class RepoStateInput extends BaseRequest {
  private constructor(
    readonly re: string,
    readonly repo: RepoState,
  ) {
    super();
  }

  static from(raw: unknown): RepoStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, [
        're',
        'git',
        'reason',
        'branch',
        'branches',
        'changed',
        'ahead',
      ]);
      return new RepoStateInput(f.uuid('re'), {
        git: f.boolean('git'),
        reason: f.optionalText('reason', 20),
        branch: f.optionalText('branch', 250),
        branches: f.optionalTextList('branches', 200, 250) ?? [],
        changed: f.integer('changed', 0, 10_000_000),
        ahead: f.integer('ahead', 0, 10_000_000),
      });
    });
  }
}
