import { BaseRequest } from '../../platform';

// 넘김 입력 (H 넘겨주기, docs/작업장.md 18.3). 메모 길이 · 같은 프로젝트인지는 Handoff가, 판이 그 작업의 것인지는 Service가 본다

/** 관리자 POST api/rooms/:id/handoffs { requestId, itemVersionId, toRoomId, note? } · MCP room_handoff */
export class HandoffInput extends BaseRequest {
  private constructor(
    readonly fromRoomId: string,
    readonly requestId: string,
    readonly itemVersionId: string,
    readonly toRoomId: string,
    readonly note: string | null,
  ) {
    super();
  }

  static from(fromRoomId: string, raw: unknown): HandoffInput {
    const body = { ...((raw ?? {}) as object), fromRoomId } as Record<string, unknown>;
    return BaseRequest.read(
      body,
      (f) =>
        new HandoffInput(
          f.uuid('fromRoomId'),
          f.uuid('requestId'),
          f.uuid('itemVersionId'),
          f.uuid('toRoomId'),
          f.optionalText('note', 2000),
        ),
    );
  }

  /** MCP room_handoff { request_id, from_room_id, item_version_id, to_room_id, note? } (Moda 에이전트) */
  static fromTool(raw: unknown): HandoffInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    return HandoffInput.from(typeof r.from_room_id === 'string' ? r.from_room_id : '', {
      requestId: r.request_id,
      itemVersionId: r.item_version_id,
      toRoomId: r.to_room_id,
      note: r.note,
    });
  }
}

/** MCP room_download_begin { version_id, part } (코드 칸의 러너, 작업 토큰, K3b-1) */
export class HandoffDownloadInput extends BaseRequest {
  private static readonly PART = /^(main|source|body|page-\d{1,2})$/;

  private constructor(
    readonly versionId: string,
    readonly part: string,
  ) {
    super();
  }

  static from(raw: unknown): HandoffDownloadInput {
    return BaseRequest.read(raw, (f) => {
      const part = f.text('part', 10);
      if (!HandoffDownloadInput.PART.test(part))
        f.reject('part', 'main · source · body · page-N 중 하나예요');
      return new HandoffDownloadInput(f.uuid('version_id'), part);
    });
  }
}
