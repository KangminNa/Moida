import { BaseRequest, type RequestFields } from '../../platform';
import { AppFeature, type FeatureText } from './app-feature';

// 기능 카드의 입력 (V5c 2026-12-24, docs/허브.md 5z-2장)

/** { when, steps, done }: 사람이 고친 글과 정리한 답이 같이 쓴다. 빈 칸은 AppFeature가 거절한다 */
export function featureText(f: RequestFields): FeatureText {
  return {
    when: f.text('when', AppFeature.TEXT_MAX),
    steps: f.optionalTextList('steps', AppFeature.STEPS_MAX, AppFeature.TEXT_MAX) ?? [],
    done: f.text('done', AppFeature.TEXT_MAX),
  };
}

/** 웹의 PUT api/app-features/:id { when, steps, done, revision }. revision은 사람이 보고 고친 판 */
export class AppFeatureEditInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly text: FeatureText,
    readonly revision: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): AppFeatureEditInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new AppFeatureEditInput(f.uuid('id'), featureText(f), f.integer('revision', 1, 1_000_000)),
    );
  }
}
