import { BaseRequest } from '../../platform';
import { TurnDrafts } from './turn-drafts.policy';

/** 시안 하나의 입력: 결과물 id나 작업의 그림 버전 id(Penpot 시안, G3) 하나 · 제목 · 한 줄 설명 */
interface DraftPick {
  outputId: string | null;
  roomVersionId: string | null;
  title: string;
  note: string;
}

/**
 * MCP offer_drafts { summary, work_item_id?, drafts: [{ output_id | room_version_id, title, note? }] } (docs/운영.md 13.4, P4, 작업 토큰):
 * 대표가 디자이너 에이전트의 시안 2~3벌을 대화의 시안 고르기 카드로 낸다. 결과물이 시안(HTML)인지는 DraftOutputQuery가,
 * 작업의 버전이 그림인지는 workshop이 본다 (G3 2026-12-06: Penpot 보드를 room_design_keep으로 남긴 그림 버전)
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
          const output = d.optionalText('output_id', 36) === null ? null : d.uuid('output_id');
          const version =
            d.optionalText('room_version_id', 36) === null ? null : d.uuid('room_version_id');
          if ((output === null) === (version === null))
            d.reject('output_id', 'output_id와 room_version_id 가운데 하나만 적어요');
          return {
            outputId: output,
            roomVersionId: version,
            title: d.text('title', TurnDrafts.TITLE_MAX).trim(),
            note: d.optionalText('note', TurnDrafts.NOTE_MAX)?.trim() ?? '',
          };
        }),
      );
    });
  }
}
