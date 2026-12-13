import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, BlobStore, Database, NotFound } from '../../platform';
import { HandoffQuery } from '../room/handoff.query';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import { comments, items, suggestions } from '../workshop.schema';
import type {
  CommentRow,
  DesignFileRow,
  ItemRow,
  ItemVersionRow,
  ReviewRow,
  SuggestionRow,
} from '../workshop.tables';
import type { RoomLookInput, VersionFileInput } from './item.input';
import {
  CommentView,
  ItemBoardView,
  ItemPutView,
  ItemVersionView,
  ItemView,
  RoomWorkView,
  SuggestionView,
} from './item.view';
import { ItemFiles } from './item-files.policy';

/** 적용하지 않은 AI 사본 (design_files 줄 + 실행 수) */
type AiCopyLine = Pick<DesignFileRow, 'created_at'> & { file_id: string; runs: number };
/** 제안 한 줄 (목록에서는 body가 null) */
type SuggestionLine = Omit<SuggestionRow, 'body'> & { body: string | null };

/** 판 한 줄 (목록에서는 body가 null), 그 판의 검토 (W3e-2, 없으면 칸이 null) */
type VersionLine = Omit<ItemVersionRow, 'blob_hash' | 'source_blob_hash'> & {
  /** 찍은 카드뉴스 템플릿 (W4b) */
  template_id: string | null;
  has_file: boolean;
  review_id: string | null;
  review_state: ReviewRow['state'] | null;
  review_verdict: ReviewRow['verdict'];
  review_summary: string | null;
  review_skip_reason: ReviewRow['skip_reason'];
  review_ended_at: Date | null;
  /** 템플릿 규칙 검사 (W4a): [{ template, n, issues }] */
  checks: { template: string; n: number; issues: { code: string; message: string }[] }[];
  /** 카드뉴스의 장들 (W4b) */
  pages: { page: number; width: number; height: number; bytes: number }[];
};

/**
 * 내려줄 판의 파일 하나. 그림 · PDF · 글자는 바로 보고, HTML 시안은 view=1일 때만 격리해서 연다
 * (task의 OutputFile과 같은 sandbox: 스크립트는 돌지만 다른 출처라 로그인 쿠키 · API에 닿지 못한다). 그 밖은 내려받기
 */
export class ItemFile {
  static readonly CSP = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'";
  static readonly VIEW_CSP =
    "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads; frame-ancestors 'self'";

  constructor(
    private readonly name: string,
    private readonly stored: string,
    readonly size: number,
    readonly stream: Readable,
    private readonly view: boolean,
  ) {}

  private get isolated(): boolean {
    return this.view && this.stored === ItemFiles.HTML;
  }

  get mime(): string {
    if (this.isolated) return 'text/html; charset=utf-8';
    return this.stored.startsWith('text/') ? 'text/plain; charset=utf-8' : this.stored;
  }

  get csp(): string {
    return this.isolated ? ItemFile.VIEW_CSP : ItemFile.CSP;
  }

  get disposition(): string {
    const inline = this.isolated || ItemFiles.canInline(this.stored);
    const ascii = this.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(this.name)}`;
  }
}

// 결과물 · 판 · 댓글 읽기 (docs/작업장.md 12.4 · 12.5): 주인은 공간의 작업, 회원은 참여한 작업 (RoomQuery.seat, 아니면 404)
@Injectable()
export class ItemQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
    private readonly handoffs: HandoffQuery,
  ) {
    super(db);
  }

  /** 작업의 판: 결과물(새것부터 200개)과 판들(본문 없이), 댓글(500개) */
  async board(actor: Actor, roomId: string): Promise<ItemBoardView> {
    return this.boardOf(await this.rooms.seat(actor, roomId, false), false);
  }

  /**
   * 에이전트 (MCP room, W1b-3): 그 일의 작업 개요 · 결과물과 판(본문 없이) · 열린 댓글.
   * item_id를 주면 그 결과물 하나와 모든 판 (글은 본문까지)
   */
  async forWork(actor: Actor, req: RoomLookInput): Promise<RoomWorkView | ItemView> {
    if (req.itemId !== null) {
      const item = await this.row(items, {
        id: req.itemId,
        room_id: await this.rooms.workRoom(actor),
      });
      if (!item) throw new NotFound('없는 결과물이에요');
      return this.detail(actor, item.id);
    }
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), false);
    return new RoomWorkView(
      seat.room,
      await this.boardOf(seat, true),
      // 받은 것은 그 작업의 에이전트에게만 (회원의 AI 토큰은 회원 화면과 같게 보지 않는다)
      actor.kind === 'agent' ? await this.handoffs.received(seat.room.space_id, seat.room.id) : [],
    );
  }

  private async boardOf(seat: RoomSeat, openOnly: boolean): Promise<ItemBoardView> {
    const rows = await this.sql<ItemRow[]>`
      SELECT * FROM workshop.items WHERE room_id = ${seat.room.id}
      ORDER BY created_at DESC LIMIT 200`;
    const versions = await this.lines(
      rows.map((i) => i.id),
      false,
    );
    const notes = await this.sql<CommentRow[]>`
      SELECT * FROM workshop.comments WHERE room_id = ${seat.room.id}
        ${openOnly ? this.sql`AND resolved_at IS NULL` : this.sql``}
      ORDER BY created_at LIMIT 500`;
    const open = await this.openOf(
      rows.map((i) => i.id),
      false,
    );
    const copies = await this.aiCopies(rows.map((i) => i.id));
    return new ItemBoardView(
      rows.map((i) => ItemQuery.viewOf(i, versions, open, copies)),
      notes.map((c) => new CommentView(c)),
    );
  }

  /** 결과물 하나와 모든 판 (글은 본문까지) */
  async detail(actor: Actor, itemId: string): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, await this.roomOf(actor, itemId), false);
    const item = await this.row(items, { id: itemId, room_id: seat.room.id });
    if (!item) throw new NotFound('없는 결과물이에요');
    return ItemQuery.viewOf(
      item,
      await this.lines([item.id], true),
      await this.openOf([item.id], true),
      await this.aiCopies([item.id]),
    );
  }

  /** MCP room_put의 답 (W3e-1): 결과물과 방금 낸 제안 */
  async putResult(actor: Actor, itemId: string, suggestionId: string | null): Promise<ItemPutView> {
    const item = await this.detail(actor, itemId);
    if (suggestionId === null) return new ItemPutView(item, null);
    const row = await this.row(suggestions, { id: suggestionId, item_id: itemId });
    if (!row) throw new NotFound('없는 제안이에요');
    return new ItemPutView(item, new SuggestionView(row));
  }

  /** 제안이 있는 작업 (보는 사람의 공간에서, 없으면 404) */
  async suggestionRoom(actor: Actor, suggestionId: string): Promise<string> {
    const row = await this.row(suggestions, {
      id: suggestionId,
      space_id: RoomSeat.spaceOf(actor),
    });
    if (!row) throw new NotFound('없는 제안이에요');
    return row.room_id;
  }

  /** 판의 파일 (파일 · 시안만, 글은 404) */
  async file(actor: Actor, req: VersionFileInput): Promise<ItemFile> {
    const space = RoomSeat.spaceOf(actor);
    const [row] = await this.sql<(ItemVersionRow & { room_id: string; title: string })[]>`
      SELECT v.*, i.room_id, i.title FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE v.id = ${req.id} AND i.space_id = ${space}`;
    // 카드뉴스의 장 (W4b): ?page=N
    const [page] =
      row && req.page !== null
        ? await this.sql<{ blob_hash: string; bytes: string }[]>`
            SELECT blob_hash, bytes FROM workshop.card_pages
            WHERE item_version_id = ${row.id} AND page = ${req.page}`
        : [];
    const hash = req.source
      ? row?.source_blob_hash
      : req.page !== null
        ? page?.blob_hash
        : row?.blob_hash;
    if (!row || !hash) throw new NotFound('없는 파일이에요');
    await this.rooms.seat(actor, row.room_id, false);
    if (page)
      return new ItemFile(
        `${row.title}-v${row.n}-${req.page}.png`,
        'image/png',
        Number(page.bytes),
        await this.blobs.open(hash),
        false,
      );
    const stream = await this.blobs.open(hash);
    if (req.source)
      return new ItemFile(
        `${row.title}-v${row.n}.penpot`,
        'application/octet-stream',
        Number(row.source_bytes),
        stream,
        false,
      );
    return new ItemFile(
      row.title,
      row.mime ?? 'application/octet-stream',
      Number(row.bytes),
      stream,
      req.view,
    );
  }

  /** 결과물이 있는 작업 (보는 사람의 공간에서, 없으면 404). 자리는 부르는 쪽이 seat로 본다 */
  async roomOf(actor: Actor, itemId: string): Promise<string> {
    const item = await this.row(items, { id: itemId, space_id: RoomSeat.spaceOf(actor) });
    if (!item) throw new NotFound('없는 결과물이에요');
    return item.room_id;
  }

  /** 결과물이 있는 작업의 프로젝트 (프로젝트 파일로 알리기, 서버 자신, 2026-12-13). 없으면 null */
  async projectOf(actor: Actor, spaceId: string, itemId: string): Promise<string | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<{ project_id: string | null }[]>`
      SELECT r.project_id::text FROM workshop.items i JOIN workshop.rooms r ON r.id = i.room_id
      WHERE i.id = ${itemId} AND i.space_id = ${spaceId}`;
    return row?.project_id ?? null;
  }

  /** 댓글이 있는 작업 (보는 사람의 공간에서, 없으면 404) */
  async commentRoom(actor: Actor, commentId: string): Promise<string> {
    const comment = await this.row(comments, { id: commentId, space_id: RoomSeat.spaceOf(actor) });
    if (!comment) throw new NotFound('없는 댓글이에요');
    return comment.room_id;
  }

  /** 넘긴 해시 중 판이 가리키는 것 (platform BlobSweepJob) */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ hash: string }[]>`
      SELECT blob_hash AS hash FROM workshop.item_versions
      WHERE blob_hash = ANY(${hashes as string[]}::text[])
      UNION
      SELECT source_blob_hash FROM workshop.item_versions
      WHERE source_blob_hash = ANY(${hashes as string[]}::text[])
      UNION
      SELECT blob_hash FROM workshop.card_pages WHERE blob_hash = ANY(${hashes as string[]}::text[])`;
    return rows.map((r) => r.hash);
  }

  /** 판들 (새것부터). withBody가 아니면 본문 없이 */
  private lines(itemIds: readonly string[], withBody: boolean): Promise<VersionLine[]> {
    return this.sql<VersionLine[]>`
      SELECT v.id, v.item_id, v.n, ${withBody ? this.sql`v.body` : this.sql`NULL::text AS body`}, v.mime, v.bytes,
        v.blob_hash IS NOT NULL AS has_file, v.source_bytes, v.penpot_revn, v.output_id, v.by_kind, v.by_id,
        v.engine, v.note, v.created_at, v.template_version_id, v.link,
        ${withBody ? this.sql`v.card_slots` : this.sql`NULL::jsonb AS card_slots`},
        (SELECT tv.template_id FROM workshop.template_versions tv WHERE tv.id = v.template_version_id) AS template_id,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('page', p.page, 'width', p.width, 'height', p.height,
            'bytes', p.bytes) ORDER BY p.page), '[]'::jsonb)
          FROM workshop.card_pages p WHERE p.item_version_id = v.id) AS pages,
        r.id AS review_id, r.state AS review_state, r.verdict AS review_verdict, r.summary AS review_summary,
        r.skip_reason AS review_skip_reason, r.ended_at AS review_ended_at,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('template', t.name, 'n', tv.n, 'issues', c.issues)
            ORDER BY t.name), '[]'::jsonb)
          FROM workshop.version_checks c
          JOIN workshop.template_versions tv ON tv.id = c.template_version_id
          JOIN workshop.templates t ON t.id = tv.template_id
          WHERE c.item_version_id = v.id) AS checks
      FROM workshop.item_versions v
      LEFT JOIN workshop.reviews r ON r.item_version_id = v.id
      WHERE v.item_id = ANY(${itemIds as string[]}::uuid[])
      ORDER BY v.item_id, v.n DESC`;
  }

  /** 열린 제안들 (먼저 온 것부터). withBody가 아니면 글 없이 */
  private openOf(itemIds: readonly string[], withBody: boolean): Promise<SuggestionLine[]> {
    return this.sql<SuggestionLine[]>`
      SELECT id, space_id, room_id, item_id, base_n,
        ${withBody ? this.sql`body` : this.sql`NULL::text AS body`}, note, by_kind, by_id, engine, state,
        accepted, dropped, closed_at, closed_by_kind, closed_by_id, review_id, version, created_at
      FROM workshop.suggestions
      WHERE item_id = ANY(${itemIds as string[]}::uuid[]) AND state = 'open'
      ORDER BY item_id, created_at`;
  }

  /** 적용하지 않은 Penpot AI 사본과 그 실행 수 (K2c: 결과물 화면 · 작업공간의 "본 파일로 적용") */
  private async aiCopies(itemIds: readonly string[]): Promise<Map<string, AiCopyLine>> {
    if (itemIds.length === 0) return new Map();
    const rows = await this.sql<(AiCopyLine & { item_id: string })[]>`
      SELECT f.item_id, f.ai_file_id AS file_id, f.created_at,
        (SELECT count(*)::int FROM workshop.design_runs r
          WHERE r.item_id = f.item_id AND r.ai_file_id = f.ai_file_id) AS runs
      FROM workshop.design_files f
      WHERE f.item_id = ANY(${itemIds as string[]}::uuid[]) AND f.applied_at IS NULL`;
    return new Map(rows.map((r) => [r.item_id, r]));
  }

  private static viewOf(
    item: ItemRow,
    versions: readonly VersionLine[],
    open: readonly SuggestionLine[],
    copies: ReadonlyMap<string, AiCopyLine>,
  ): ItemView {
    return new ItemView(
      item,
      versions
        .filter((v) => v.item_id === item.id)
        .map(
          (v) =>
            new ItemVersionView(
              v,
              v.review_id === null || v.review_state === null
                ? null
                : {
                    id: v.review_id,
                    state: v.review_state,
                    verdict: v.review_verdict,
                    summary: v.review_summary ?? '',
                    skip_reason: v.review_skip_reason,
                    ended_at: v.review_ended_at,
                  },
              v.checks,
              v.pages,
              v.template_id,
            ),
        ),
      open.filter((s) => s.item_id === item.id).map((s) => new SuggestionView(s)),
      copies.get(item.id) ?? null,
    );
  }
}
