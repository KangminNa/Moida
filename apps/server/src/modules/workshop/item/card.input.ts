import { BaseRequest, type RequestFields } from '../../platform';
import { CardDeck } from './card-deck.policy';
import { ItemFiles } from './item-files.policy';

// 카드뉴스 입력 (작업장 W4b, docs/작업장.md 15.2). 슬롯의 뜻(템플릿에 있는지 · 그림인지)은 CardDeck이 본다.
// cards: [{ slots: { 이름: 글자 | 그림 파일 버전 id } }] (1~20장)
export class CardInput extends BaseRequest {
  private constructor(
    readonly requestId: string | null,
    /** 새 버전을 더할 카드뉴스 결과물 (없으면 새 결과물) */
    readonly itemId: string | null,
    readonly title: string | null,
    /** 없으면 그 결과물의 마지막 버전이 찍은 템플릿 */
    readonly templateId: string | null,
    readonly cards: readonly Readonly<Record<string, unknown>>[],
    readonly note: string,
  ) {
    super();
  }

  /** POST api/rooms/:id/cards { requestId, title, templateId, cards, note? } */
  static create(raw: unknown): CardInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CardInput(
          f.uuid('requestId'),
          null,
          f.text('title', ItemFiles.NAME_MAX),
          f.uuid('templateId'),
          CardInput.cards(f),
          f.optionalText('note', 300) ?? '',
        ),
    );
  }

  /** POST api/room-items/:id/cards { requestId, templateId?, cards, note? } */
  static revise(itemId: string, raw: unknown): CardInput {
    return BaseRequest.read({ ...(raw as object), itemId }, (f) => {
      const templateId = f.optionalText('templateId', 36) === null ? null : f.uuid('templateId');
      return new CardInput(
        f.uuid('requestId'),
        f.uuid('itemId'),
        null,
        templateId,
        CardInput.cards(f),
        f.optionalText('note', 300) ?? '',
      );
    });
  }

  /** MCP room_card { request_id?, item_id?, title?, template_id, cards, note? } (새 결과물은 title이 있어야) */
  static fromTool(raw: unknown): CardInput {
    return BaseRequest.read(raw, (f) => {
      const id = (key: string) => (f.optionalText(key, 36) === null ? null : f.uuid(key));
      const itemId = id('item_id');
      const title = f.optionalText('title', ItemFiles.NAME_MAX);
      if (itemId === null && title === null)
        f.reject('title', '새 카드뉴스에는 제목이 있어야 해요');
      return new CardInput(
        id('request_id'),
        itemId,
        title,
        f.uuid('template_id'),
        CardInput.cards(f),
        f.optionalText('note', 300) ?? '',
      );
    });
  }

  private static cards(f: RequestFields): Readonly<Record<string, unknown>>[] {
    return f.nestedList('cards', CardDeck.PAGES_MAX).map((card) => card.optionalRecord('slots'));
  }
}
