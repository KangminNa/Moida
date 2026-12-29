import type { PageShotRow } from '../hub.tables';

/** 화면 사진 한 장. 그림은 GET api/page-shots/:id/image */
export class PageShotView {
  constructor(private readonly r: Readonly<PageShotRow>) {}

  toJSON() {
    const r = this.r;
    return {
      id: r.id,
      chatId: r.chat_id,
      /** 후보가 찍었으면 그 후보의 일 (O4b). 아니면 null */
      rivalId: r.rival_id,
      side: r.side,
      path: r.path,
      width: r.width,
      height: r.height,
      /** 옆으로 넘친 px */
      wide: r.wide,
      status: r.status,
      /** 콘솔 오류 수 */
      errors: r.errors,
      /** 막힌 바깥 요청 수: 바깥 글꼴 · 그림이 빠져 보일 수 있다 */
      blocked: r.blocked,
      more: r.more,
      /** 고친 뒤 사진에 실린, 고치기 전의 문제 한 줄 */
      note: r.note,
      createdAt: r.created_at.toISOString(),
    };
  }
}

export class PageShotListView {
  constructor(private readonly shots: readonly PageShotView[]) {}

  toJSON() {
    return { shots: this.shots.map((s) => s.toJSON()) };
  }
}
