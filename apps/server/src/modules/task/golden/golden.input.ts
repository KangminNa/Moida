import { BaseRequest } from '../../platform';
import { GoldenTask } from './golden-task';

/** 능력 task_golden_propose { task_id, criteria, note? }: Moda가 골든 과제 후보를 올린다 */
export class ProposeGoldenInput extends BaseRequest {
  private constructor(
    readonly taskId: string,
    readonly criteria: readonly string[],
    readonly note: string | null,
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
        ),
    );
  }
}
