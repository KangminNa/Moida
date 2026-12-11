import { BaseRequest, type RequestFields, type VersionTarget } from '../../platform';
import { ProjectRun, type RunAsk } from './project-run';
import type { RunCriterion } from './run-criteria.policy';

// 끝까지 모드 입력의 모양 (2026-12-11). 뜻(조건의 종류 · 개수, 목표 길이)은 ProjectRun · RunCriteria가 본다

/** POST api/projects/:id/runs { requestId, goal, done: [{ kind, ids?, items?, name? }], budget?: { hours?, turns? } } */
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
    return BaseRequest.read({ ...(raw as object), projectId }, (f) => {
      const [hours, turns] = RunAskFields.budget(raw, f);
      return new ProjectRunStartInput(
        f.uuid('projectId'),
        f.requestId(),
        f.text('goal', ProjectRun.GOAL_MAX),
        RunAskFields.done(f),
        hours,
        turns,
      );
    });
  }
}

/**
 * MCP project_run_propose { goal, done: [{ kind, ids?, items?, name? }], budget?: { hours?, turns? } } (2026-12-11 R3, 작업 토큰):
 * 대표가 대화에 "끝까지 시작" 카드를 낸다. 시작은 관리자가 카드에서 (POST api/projects/:id/runs)
 */
export class ProjectRunProposeInput extends BaseRequest {
  private constructor(
    readonly goal: string,
    readonly done: readonly RunCriterion[],
    readonly hours: number | null,
    readonly turns: number | null,
  ) {
    super();
  }

  static from(raw: unknown): ProjectRunProposeInput {
    return BaseRequest.read(raw, (f) => {
      const [hours, turns] = RunAskFields.budget(raw, f);
      return new ProjectRunProposeInput(
        f.text('goal', ProjectRun.GOAL_MAX).trim(),
        RunAskFields.done(f),
        hours,
        turns,
      );
    });
  }
}

/** 시작 · 제안이 함께 읽는 칸: 끝 조건 목록과 예산 (뜻은 RunCriteria · ProjectRun이 본다) */
// biome-ignore lint/complexity/noStaticOnlyClass: 입력 둘이 같은 칸을 읽는 한 곳
class RunAskFields {
  static readonly DONE_MAX = 20;

  static done(f: RequestFields): RunCriterion[] {
    return f.nestedList('done', RunAskFields.DONE_MAX).map((c) => ({
      kind: c.text('kind', 40),
      ...(c.optionalTextList('ids', 100, 40) ? { ids: c.optionalTextList('ids', 100, 40) } : {}),
      ...(c.optionalTextList('items', 20, 400)
        ? { items: c.optionalTextList('items', 20, 400) }
        : {}),
      ...(c.optionalText('name', 40) ? { name: c.optionalText('name', 40) } : {}),
    })) as RunCriterion[];
  }

  static budget(raw: unknown, f: RequestFields): [number | null, number | null] {
    if ((raw as { budget?: unknown } | null)?.budget === undefined) return [null, null];
    const budget = f.nested('budget');
    return [
      budget.optionalInteger('hours', 1, ProjectRun.HOURS_MAX) ?? null,
      budget.optionalInteger('turns', 1, ProjectRun.TURNS_MAX) ?? null,
    ];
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
