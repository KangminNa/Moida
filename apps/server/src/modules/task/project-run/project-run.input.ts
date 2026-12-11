import { BaseRequest, type VersionTarget } from '../../platform';
import { ProjectRun, type RunAsk } from './project-run';
import type { RunCriterion } from './run-criteria.policy';

// 끝까지 모드 입력의 모양 (2026-12-11). 뜻(조건의 종류 · 개수, 목표 길이)은 ProjectRun · RunCriteria가 본다

/** POST api/projects/:id/runs { requestId, goal, done: [{ kind, ids?, items? }], budget?: { hours?, turns? } } */
export class ProjectRunStartInput extends BaseRequest implements RunAsk {
  private constructor(
    readonly projectId: string,
    readonly requestId: string,
    readonly goal: string,
    readonly done: readonly RunCriterion[],
    readonly hours: number | null,
    readonly turns: number | null,
  ) {
    super();
  }

  static from(projectId: string, raw: unknown): ProjectRunStartInput {
    const body = (raw ?? {}) as { budget?: unknown };
    return BaseRequest.read({ ...(raw as object), projectId }, (f) => {
      const done = f.nestedList('done', 20).map((c) => ({
        kind: c.text('kind', 40),
        ...(c.optionalTextList('ids', 100, 40) ? { ids: c.optionalTextList('ids', 100, 40) } : {}),
        ...(c.optionalTextList('items', 20, 400)
          ? { items: c.optionalTextList('items', 20, 400) }
          : {}),
      })) as RunCriterion[];
      const budget = body.budget === undefined ? null : f.nested('budget');
      return new ProjectRunStartInput(
        f.uuid('projectId'),
        f.requestId(),
        f.text('goal', ProjectRun.GOAL_MAX),
        done,
        budget?.optionalInteger('hours', 1, ProjectRun.HOURS_MAX) ?? null,
        budget?.optionalInteger('turns', 1, ProjectRun.TURNS_MAX) ?? null,
      );
    });
  }
}

/** POST api/project-runs/:id/stop { version } */
export class ProjectRunStopInput extends BaseRequest implements VersionTarget {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): ProjectRunStopInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new ProjectRunStopInput(f.uuid('id'), f.version()),
    );
  }
}

/** GET api/project-runs/:id */
export class ProjectRunIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ProjectRunIdInput {
    return BaseRequest.read({ id }, (f) => new ProjectRunIdInput(f.uuid('id')));
  }
}
