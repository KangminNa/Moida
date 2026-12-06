import type {
  CommentRow,
  ItemRow,
  ItemVersionRow,
  ReviewRow,
  RoomRow,
  SuggestionRow,
} from '../workshop.tables';

// 결과물 · 판 · 댓글의 응답 모양 (docs/작업장.md 12.4 · 12.5). 주인과 회원이 같은 모양을 본다.
// 파일은 해시를 내보내지 않는다: 판의 id로 GET api/room-versions/:id/file

/** 판 하나. 목록(판)에서는 글 본문을 싣지 않는다 (body null로 읽음) */
export class ItemVersionView {
  constructor(
    private readonly row: Readonly<
      Pick<
        ItemVersionRow,
        | 'id'
        | 'n'
        | 'body'
        | 'mime'
        | 'bytes'
        | 'source_bytes'
        | 'penpot_revn'
        | 'link'
        | 'output_id'
        | 'by_kind'
        | 'by_id'
        | 'engine'
        | 'note'
        | 'template_version_id'
        | 'card_slots'
        | 'created_at'
      >
    >,
    /** 이 판의 검토 (W3e-2, 검토 먼저를 켠 작업의 회원 · 에이전트 판) */
    private readonly review: Readonly<
      Pick<ReviewRow, 'id' | 'state' | 'verdict' | 'summary' | 'skip_reason' | 'ended_at'>
    > | null = null,
    /** 템플릿 규칙 검사 (W4a, docs/작업장.md 15.1): [{ template, n, issues: [{ code, message }] }]. 막지 않고 보이기만 */
    private readonly checks: readonly {
      template: string;
      n: number;
      issues: readonly { code: string; message: string }[];
    }[] = [],
    /** 카드뉴스의 장들 (W4b, docs/작업장.md 15.2): PNG는 ?page=N */
    private readonly pages: readonly {
      page: number;
      width: number;
      height: number;
      bytes: number;
    }[] = [],
    /** 찍은 카드뉴스 템플릿 (W4b) */
    private readonly templateId: string | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      n: r.n,
      body: r.body,
      mime: r.mime,
      bytes: Number(r.bytes),
      // Penpot 판 (W2d): .penpot 묶음은 ?part=source, 그 파일의 revn
      sourceBytes: Number(r.source_bytes),
      penpotRevn: r.penpot_revn,
      /** 코드 작업의 링크 판 (C): { kind: pull_request · preview · branch, url, state } */
      link: (r.link ?? null) as { kind: string; url: string; state: string | null } | null,
      outputId: r.output_id,
      byKind: r.by_kind,
      byId: r.by_id,
      engine: r.engine,
      note: r.note,
      review: this.review
        ? {
            id: this.review.id,
            state: this.review.state,
            verdict: this.review.verdict,
            summary: this.review.summary,
            skipReason: this.review.skip_reason,
            endedAt: this.review.ended_at?.toISOString() ?? null,
          }
        : null,
      checks: this.checks,
      templateVersionId: r.template_version_id,
      templateId: this.templateId,
      // 장마다 슬롯 값 { cards: [{ slots }] } (W4b, 목록에서는 null: 결과물 하나를 열 때만)
      cardSlots: r.card_slots as { cards: { slots: Record<string, string> }[] } | null,
      pages: this.pages.map((p) => ({ ...p, bytes: Number(p.bytes) })),
      createdAt: r.created_at.toISOString(),
    };
  }
}

/**
 * AI 제안 하나 (W3e-1, docs/작업장.md 14.5). 목록(판)에서는 글을 싣지 않는다 (body null로 읽음).
 * 편집기가 지금 초안과 문단 단위로 견준다
 */
export class SuggestionView {
  constructor(
    private readonly row: Readonly<Omit<SuggestionRow, 'body'> & { body: string | null }>,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      itemId: r.item_id,
      baseN: r.base_n,
      body: r.body,
      note: r.note,
      byKind: r.by_kind,
      byId: r.by_id,
      engine: r.engine,
      state: r.state,
      accepted: r.accepted,
      dropped: r.dropped,
      closedAt: r.closed_at?.toISOString() ?? null,
      reviewId: r.review_id,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 결과물 하나와 그 판들 (새 판부터), 열린 제안들 (먼저 온 것부터) */
export class ItemView {
  constructor(
    private readonly row: Readonly<ItemRow>,
    private readonly versions: readonly ItemVersionView[],
    private readonly suggestions: readonly SuggestionView[] = [],
    /** 적용하지 않은 Penpot AI 사본 (K2c, design_files 줄 하나와 그 실행 수). 없으면 null */
    private readonly aiCopy: { file_id: string; created_at: Date; runs: number } | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    const c = this.aiCopy;
    return {
      id: r.id,
      roomId: r.room_id,
      kind: r.kind,
      title: r.title,
      penpotFileId: r.penpot_file_id,
      aiCopy: c && { fileId: c.file_id, createdAt: c.created_at.toISOString(), runs: c.runs },
      byKind: r.by_kind,
      byId: r.by_id,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      versions: this.versions.map((v) => v.toJSON()),
      suggestions: this.suggestions.map((s) => s.toJSON()),
    };
  }
}

/** MCP room_put의 답: 결과물과, 이미 있는 글에 낸 것이면 그 제안 (아니면 null) */
export class ItemPutView {
  constructor(
    private readonly item: ItemView,
    private readonly suggestion: SuggestionView | null,
  ) {}

  toJSON() {
    return { item: this.item.toJSON(), suggestion: this.suggestion?.toJSON() ?? null };
  }
}

/** 댓글 하나. anchor는 화면이 정한 자리 (글의 문단 · 그림의 점 등, 서버는 모양만 본다) */
export class CommentView {
  constructor(private readonly row: Readonly<CommentRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      itemVersionId: r.item_version_id,
      anchor: r.anchor,
      body: r.body,
      byKind: r.by_kind,
      byId: r.by_id,
      resolved: r.resolved_at !== null,
      resolvedAt: r.resolved_at?.toISOString() ?? null,
      reviewId: r.review_id,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 작업의 판: 결과물들(새것부터, 판의 본문 없이)과 댓글들 */
export class ItemBoardView {
  constructor(
    private readonly items: readonly ItemView[],
    private readonly comments: readonly CommentView[],
  ) {}

  toJSON() {
    return {
      items: this.items.map((i) => i.toJSON()),
      comments: this.comments.map((c) => c.toJSON()),
    };
  }
}

/** MCP room (에이전트, W1b-3): 그 일의 작업 개요와 판 (결과물 · 최근 판들 · 열린 댓글) */
export class RoomWorkView {
  constructor(
    private readonly room: Readonly<Pick<RoomRow, 'id' | 'kind' | 'name' | 'goal' | 'state'>>,
    private readonly board: ItemBoardView,
    /** 앞 작업에서 받은 것 (H 넘겨주기, HandoffJobView) */
    private readonly received: readonly { toJSON(): unknown }[] = [],
  ) {}

  toJSON() {
    const r = this.room;
    return {
      room: {
        id: r.id,
        kind: r.kind,
        name: r.name,
        goal: r.goal,
        archived: r.state === 'archived',
      },
      ...this.board.toJSON(),
      received: this.received.map((r) => r.toJSON()),
    };
  }
}

/**
 * Penpot 프로젝트의 파일들 (W2d 가져오기). 이미 가져온 파일은 그 결과물과 마지막 판의 revn,
 * 지금 revn과 다르면 newer (새 버전 있음), AI의 사본 파일이면 aiFor (W3f-1)
 */
export class PenpotFileListView {
  constructor(
    private readonly files: readonly {
      id: string;
      name: string;
      revn: number;
      modifiedAt: string | null;
    }[],
    private readonly known: ReadonlyMap<
      string,
      { itemId: string | null; lastRevn: number | null; aiFor: string | null }
    >,
  ) {}

  toJSON() {
    return {
      files: this.files.map((f) => {
        const seen = this.known.get(f.id);
        return {
          fileId: f.id,
          name: f.name,
          revn: f.revn,
          modifiedAt: f.modifiedAt,
          itemId: seen?.itemId ?? null,
          lastRevn: seen?.lastRevn ?? null,
          newer: seen?.lastRevn !== f.revn,
          /** AI의 사본 파일이면 그 원본 결과물 (W3f-1) */
          aiFor: seen?.aiFor ?? null,
        };
      }),
    };
  }
}
