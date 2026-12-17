import type { TransferRow } from '../hub.tables';

// 옮긴 파일의 읽기 모양 (허브 앱의 올리기 답 · Moda의 hub_file_offer · hub_file). 내용(해시)은 싣지 않는다

/** 옮긴 파일 하나 */
export class HubTransferView {
  constructor(private readonly r: Readonly<TransferRow>) {}

  toJSON() {
    const r = this.r;
    return {
      transferId: r.id,
      hubId: r.hub_id,
      /** up: 허브 → 서버, down: 서버 → 허브 */
      direction: r.direction,
      name: r.name,
      mime: r.mime,
      size: r.size_bytes,
      expiresAt: r.expires_at.toISOString(),
    };
  }
}

/**
 * MCP hub_file: 올린 파일의 내용. 글자 파일은 480KB까지 글로, 그림은 5MB까지 그림으로 (MCP image content),
 * 나머지는 정보만 (reason: not_text · too_large)
 */
export class HubFileView {
  constructor(
    private readonly r: Readonly<TransferRow>,
    private readonly text: string | null,
    private readonly image: string | null,
    private readonly reason: 'not_text' | 'too_large' | null,
  ) {}

  toJSON() {
    return {
      file: new HubTransferView(this.r).toJSON(),
      text: this.text,
      /** 그림이면 함께 실린다 */
      image: this.image !== null,
      reason: this.reason,
    };
  }

  images() {
    return this.image === null ? [] : [{ data: this.image, mimeType: this.r.mime }];
  }
}
