import { BaseRequest } from '../../platform';
import { GoldenTask } from './golden-task';

/** 능력 task_golden_propose { task_id, criteria, note?, kind? }: Moda가 골든 과제 후보를 올린다 (kind가 없으면 출처 회차로 짐작) */
export class ProposeGoldenInput extends BaseRequest {
  private constructor(
    readonly taskId: string,
    readonly criteria: readonly string[],
    readonly note: string | null,
    readonly kind: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ProposeGoldenInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ProposeGoldenInput(
          f.uuid('task_id'),
          f.optionalTextList('criteria', GoldenTask.CRITERIA_MAX, GoldenTask.LINE_MAX) ?? [],
          f.optionalText('note', GoldenTask.NOTE_MAX),
          f.optionalText('kind', 20),
        ),
    );
  }
}

/** POST api/golden/:id/kind { version, kind }: 관리자가 유형을 바꾼다 (값 목록은 엔티티가 본다) */
export class GoldenKindInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly kind: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): GoldenKindInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new GoldenKindInput(f.uuid('id'), f.version(), f.text('kind', 20)),
    );
  }
}
