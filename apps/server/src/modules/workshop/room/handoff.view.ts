import type { HandoffRow, ItemRow, ItemVersionRow, RoomRow } from '../workshop.tables';

// 넘김의 응답 모양 (H 넘겨주기, docs/작업장.md 18.3). 관리자 화면과 에이전트의 일 · 도구가 보는 칸이 달라 나눈다

/** 넘김 한 줄에 함께 읽는 칸: 두 작업의 이름 · 결과물 · 판 */
export type HandoffLineRow = HandoffRow & {
  from_name: RoomRow['name'];
  from_kind: RoomRow['kind'];
  to_name: RoomRow['name'];
  to_kind: RoomRow['kind'];
  item_id: ItemRow['id'];
  item_title: ItemRow['title'];
  item_kind: ItemRow['kind'];
} & Pick<
    ItemVersionRow,
    | 'n'
    | 'mime'
    | 'bytes'
    | 'link'
    | 'output_id'
    | 'body'
    | 'blob_hash'
    | 'source_blob_hash'
    | 'source_bytes'
  > & {
    /** 글의 바이트 수 (글이 없으면 null) */
    body_bytes: number | null;
    /** 카드뉴스의 장 수 */
    pages: number | null;
  };

/** 방금 넘긴 것 (만들기의 응답) */
export class HandoffSavedView {
  constructor(private readonly row: Readonly<HandoffRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      fromRoomId: r.from_room_id,
      toRoomId: r.to_room_id,
      itemVersionId: r.item_version_id,
      note: r.note,
      byKind: r.by_kind,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 관리자 화면의 한 줄. 판의 글 · 파일은 그 판의 길(api/room-versions/:id/file)로 연다 */
class HandoffLineView {
  constructor(private readonly row: Readonly<HandoffLineRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      from: { id: r.from_room_id, name: r.from_name, kind: r.from_kind },
      to: { id: r.to_room_id, name: r.to_name, kind: r.to_kind },
      item: { id: r.item_id, title: r.item_title, kind: r.item_kind },
      version: { id: r.item_version_id, n: r.n, mime: r.mime, bytes: Number(r.bytes) },
      link: (r.link ?? null) as { kind: string; url: string; state: string | null } | null,
      note: r.note,
      byKind: r.by_kind,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 작업 하나의 받은 것 · 넘긴 것 (최근 순) */
export class HandoffListView {
  constructor(
    private readonly received: readonly Readonly<HandoffLineRow>[],
    private readonly sent: readonly Readonly<HandoffLineRow>[],
  ) {}

  toJSON() {
    return {
      received: this.received.map((r) => new HandoffLineView(r).toJSON()),
      sent: this.sent.map((r) => new HandoffLineView(r).toJSON()),
    };
  }
}

/**
 * 에이전트의 일(next_jobs의 room.received) · MCP room의 received: 앞 작업에서 받은 것 (H-D5 읽기만).
 * 글은 앞부분만 싣고, 내 결과물에서 온 판은 output_id로 get_output을 부른다 (H-D7)
 */
export class HandoffJobView {
  constructor(
    private readonly row: Readonly<HandoffLineRow>,
    private readonly bodyMax: number,
    private readonly files: readonly HandoffFileView[],
  ) {}

  toJSON() {
    const r = this.row;
    const body = r.body ?? null;
    return {
      from_room: { id: r.from_room_id, name: r.from_name, kind: r.from_kind },
      item: { id: r.item_id, title: r.item_title, kind: r.item_kind },
      version: { id: r.item_version_id, n: r.n, mime: r.mime },
      note: r.note,
      body: body && body.length > this.bodyMax ? `${body.slice(0, this.bodyMax)}…` : body,
      body_cut: body !== null && body.length > this.bodyMax,
      link: r.link ?? null,
      output_id: r.output_id,
      /** 코드 칸의 러너가 room_download_begin으로 받아 inputs/handoff/에 둘 파일 (K3b-1) */
      files: this.files.map((f) => f.toJSON()),
      at: r.created_at.toISOString(),
    };
  }
}

/** 넘겨받은 버전의 파일 하나 (K3b-1). bytes: 카드뉴스의 장은 모른다(null) */
export class HandoffFileView {
  constructor(
    readonly part: string,
    readonly name: string,
    readonly mime: string,
    readonly bytes: number | null,
  ) {}

  toJSON() {
    return { part: this.part, name: this.name, mime: this.mime, bytes: this.bytes };
  }
}

/** MCP room_download_begin의 답: 표로 GET download_path에서 파일 하나를 받는다 */
export class HandoffTicketView {
  constructor(
    private readonly path: string,
    private readonly header: string,
    private readonly token: string,
    private readonly expiresAt: Date,
    private readonly file: HandoffFileView,
  ) {}

  toJSON() {
    return {
      download_path: this.path,
      header: this.header,
      token: this.token,
      expires_at: this.expiresAt.toISOString(),
      ...this.file.toJSON(),
    };
  }
}
