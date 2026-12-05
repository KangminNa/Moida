import type { CardPageRow, ItemVersionRow } from '../workshop.tables';

// 카드뉴스의 응답 모양 (작업장 W4b, docs/작업장.md 15.2). 장의 PNG는 GET api/room-versions/:id/file?page=N

/** MCP room_card의 답: { item_id, version_id, n, pages: [{ page, width, height, bytes }] } */
export class CardPutView {
  constructor(
    private readonly version: Readonly<Pick<ItemVersionRow, 'id' | 'item_id' | 'n'>>,
    private readonly pages: readonly Readonly<CardPageRow>[],
  ) {}

  toJSON() {
    return {
      item_id: this.version.item_id,
      version_id: this.version.id,
      n: this.version.n,
      pages: this.pages.map((p) => ({
        page: p.page,
        width: p.width,
        height: p.height,
        bytes: Number(p.bytes),
      })),
    };
  }
}
