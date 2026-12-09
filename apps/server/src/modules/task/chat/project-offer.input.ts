import { BaseRequest } from '../../platform';
import { type TurnProjectLane, TurnProjectOffer } from './turn-project-offer.policy';

/**
 * MCP project_offer { summary, lanes: [{ kind: browser | design | code | video, note? }] } (2026-12-09, 작업 토큰):
 * 대표가 프로젝트 없는 대화에 "프로젝트로 열까요?" 카드를 낸다
 */
export class ProjectOfferInput extends BaseRequest {
  private constructor(
    readonly summary: string,
    readonly lanes: readonly TurnProjectLane[],
  ) {
    super();
  }

  static from(raw: unknown): ProjectOfferInput {
    return BaseRequest.read(raw, (f) => {
      return new ProjectOfferInput(
        f.text('summary', TurnProjectOffer.SUMMARY_MAX).trim(),
        f.nestedList('lanes', TurnProjectOffer.KINDS.length).map((l) => {
          const kind = TurnProjectOffer.KINDS.find((k) => k === l.text('kind', 10));
          if (!kind) l.reject('kind', 'browser · design · code · video 가운데 하나예요');
          return {
            kind: kind ?? 'browser',
            note: l.optionalText('note', TurnProjectOffer.NOTE_MAX)?.trim() ?? '',
          };
        }),
      );
    });
  }
}
