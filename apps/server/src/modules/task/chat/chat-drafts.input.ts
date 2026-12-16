import { BaseRequest } from '../../platform';
import { TurnDrafts } from './turn-drafts.policy';

/** 시안 하나의 입력: 결과물 id · 제목 · 한 줄 설명 */
interface DraftPick {
  outputId: string;
  title: string;
  note: string;
}

/**
 * MCP offer_drafts { summary, work_item_id?, drafts: [{ output_id, title, note? }] } (docs/운영.md 13.4, P4, 작업 토큰):
 * 대표가 디자이너 에이전트의 시안 2~3벌을 대화의 시안 고르기 카드로 낸다. 결과물이 시안(HTML)인지는 DraftOutputQuery가 본다
 */
export class OfferDraftsInput extends BaseRequest {
  private constructor(
    readonly summary: string,
    readonly workItemId: string | null,
    readonly drafts: readonly DraftPick[],
  ) {
    super();
  }

  static from(raw: unknown): OfferDraftsInput {
    return BaseRequest.read(raw, (f) => {
      const item = f.optionalText('work_item_id', 36);
      return new OfferDraftsInput(
        f.text('summary', TurnDrafts.SUMMARY_MAX).trim(),
        item === null ? null : f.uuid('work_item_id'),
        f.nestedList('drafts', TurnDrafts.MAX).map((d) => {
          return {
            outputId: d.uuid('output_id'),
            title: d.text('title', TurnDrafts.TITLE_MAX).trim(),
            note: d.optionalText('note', TurnDrafts.NOTE_MAX)?.trim() ?? '',
          };
        }),
      );
    });
  }
}
