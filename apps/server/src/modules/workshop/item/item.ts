import {
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type {
  CardPageNew,
  ItemNew,
  ItemRow,
  ItemVersionNew,
  SuggestionNew,
} from '../workshop.tables';

// 작업의 결과물 하나 (workshop.items + item_versions, docs/작업장.md 12.2): 글 · 파일 · 시안(디자인 작업의 HTML) · 링크(코드 작업, C).
// 내용은 판에만 있고 판은 추가만 한다 (원칙 2). 판을 더할 때마다 결과물의 version이 오른다 (두 사람이 같은 판 위에 쓰면 409).
// 판 번호 n은 저장소가 결과물 잠금 안에서 센다 (ItemRepository.nextN)
export class Item extends TableEntity<ItemRow, ItemNew> {
  static readonly VERSIONED = 'workshop.item.versioned';
  static readonly BODY_MAX = 200_000;
  /** 제안이 열리고 닫힘 (W3e-1). 닫기는 Suggestion이 같은 주제로 */
  static readonly SUGGESTION_CHANGED = 'workshop.suggestion.changed';
  /** 글마다 열린 제안 (AI가 쏟아내지 않게) */
  static readonly SUGGESTION_OPEN_MAX = 10;
  private added: ItemVersionNew | null = null;
  private suggested: SuggestionNew | null = null;
  private pages: CardPageNew[] = [];

  private static readonly RULES: ColumnRules<ItemRow> = {
    title: (v) => {
      const title = String(v ?? '').trim();
      if (title.length < 1 || title.length > 120)
        throw new RuleViolation('제목은 1~120자예요').because('item_title');
      return title;
    },
  };

  static open(
    fields: { spaceId: string; roomId: string; kind: ItemRow['kind']; penpotFileId?: string },
    title: string,
    by: [ItemRow['by_kind'], string | null],
    now: Date,
  ): Item {
    const item = new Item(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        kind: fields.kind,
        penpot_file_id: fields.penpotFileId ?? null,
        title: '',
        by_kind: by[0],
        by_id: by[1],
        created_at: now,
      },
      true,
    );
    item.accept({ title }, Item.RULES);
    return item;
  }

  static restore(row: ItemRow): Item {
    return new Item(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  /** Penpot 결과물의 본 파일 (K2c 적용의 비교). Penpot이 아니면 422 */
  get penpotFileId(): string {
    this.assertKind('penpot');
    return this.row.penpot_file_id as string;
  }

  /** 이번 저장에 넣을 새 판 (저장소의 saveParts) */
  get addedVersion(): ItemVersionNew | null {
    return this.added;
  }

  /** 이번 저장에 넣을 카드뉴스의 장들 (W4b, 저장소의 saveParts) */
  get addedPages(): readonly CardPageNew[] {
    return this.pages;
  }

  /** 이번 저장에 넣을 새 제안 (저장소의 saveParts) */
  get addedSuggestion(): SuggestionNew | null {
    return this.suggested;
  }

  /**
   * AI 제안 (W3e-1, docs/작업장.md 14.5): AI(에이전트 · 회원의 AI)가 이미 있는 글에 내놓은 글 전체.
   * 판이 아니라 결과물의 version은 오르지 않는다 (사람의 "버전 저장"과 부딪히지 않는다). open은 지금 열린 제안 수
   */
  suggest(
    baseN: number,
    body: string,
    by: [ItemRow['by_kind'], string | null],
    engine: string | null,
    note: string,
    open: number,
    now: Date,
    reviewId: string | null = null,
  ): void {
    this.assertKind('post');
    if (by[0] === 'owner') throw new RuleViolation('제안은 AI만 남겨요').because('suggestion_by');
    if (body.length > Item.BODY_MAX)
      throw new RuleViolation('글은 200,000자까지예요').because('item_body');
    if (note.length > 300) throw new RuleViolation('메모는 300자까지예요').because('item_note');
    if (open >= Item.SUGGESTION_OPEN_MAX)
      throw new RuleViolation(
        `열린 제안이 ${Item.SUGGESTION_OPEN_MAX}개예요. 사람이 정리한 뒤에 남겨 주세요`,
      ).because('suggestion_full');
    this.suggested = {
      id: BaseEntity.newId(),
      space_id: this.row.space_id,
      room_id: this.row.room_id,
      item_id: this.id,
      base_n: Math.max(1, baseN),
      body,
      note,
      by_kind: by[0],
      by_id: by[1],
      engine,
      review_id: reviewId,
      created_at: now,
    };
    this.record(
      new DomainEvent(Item.SUGGESTION_CHANGED, 1, this.row.space_id, {
        roomId: this.row.room_id,
        itemId: this.id,
        suggestionId: this.suggested.id,
      }),
    );
  }

  /** 같은 결과물의 새 판은 같은 종류의 내용만 (글에 파일을, 시안에 그림을 얹지 않는다) */
  assertKind(kind: ItemRow['kind']): void {
    if (this.row.kind !== kind)
      throw new RuleViolation('같은 종류의 내용만 새 판으로 올려요').because('item_kind');
  }

  /** 글의 새 판. 제목도 바꿀 수 있다 (title이 null이면 그대로) */
  write(
    n: number,
    body: string,
    title: string | null,
    by: [ItemRow['by_kind'], string | null],
    note: string,
    now: Date,
  ): void {
    this.assertKind('post');
    if (body.length > Item.BODY_MAX)
      throw new RuleViolation('글은 200,000자까지예요').because('item_body');
    this.revise(n, { body }, title, by, note, now);
  }

  /** 파일 · 시안의 새 판 (platform.blobs의 해시). 결과물에서 가져오면 outputId */
  attach(
    n: number,
    blob: { hash: string; mime: string; size: number },
    outputId: string | null,
    by: [ItemRow['by_kind'], string | null],
    note: string,
    now: Date,
  ): void {
    if (this.row.kind === 'post' || this.row.kind === 'penpot' || this.row.kind === 'card')
      this.assertKind('file');
    // 영상 결과물의 판은 늘 영상 (2026-12-09, 작업장.md 21장)
    if (this.row.kind === 'video' && !blob.mime.startsWith('video/'))
      throw new RuleViolation('영상 결과물에는 영상만 쌓아요').because('item_kind');
    this.revise(
      n,
      { blob_hash: blob.hash, mime: blob.mime, bytes: blob.size, output_id: outputId },
      null,
      by,
      note,
      now,
    );
  }

  /**
   * Penpot 파일의 새 판 (W2d, docs/작업장.md 13.8): .penpot 묶음과 미리 보기 그림(없을 수 있음).
   * 제목은 Penpot의 파일 이름을 따른다. 같은 revn은 저장소가 먼저 막는다 (ItemRepository.lastRevn)
   */
  snapshot(
    n: number,
    file: { name: string; revn: number },
    source: { hash: string; size: number },
    preview: { hash: string; mime: string; size: number } | null,
    by: [ItemRow['by_kind'], string | null],
    note: string,
    now: Date,
  ): void {
    this.assertKind('penpot');
    this.revise(
      n,
      {
        blob_hash: preview?.hash ?? null,
        mime: preview?.mime ?? null,
        bytes: preview?.size ?? 0,
        source_blob_hash: source.hash,
        source_bytes: source.size,
        penpot_revn: file.revn,
      },
      file.name.slice(0, 120),
      by,
      note,
      now,
    );
  }

  /** Penpot 결과물의 본 파일을 바꾼다 (K2c: AI 사본을 본 파일로 적용). 판은 따로 snapshot으로 */
  adopt(penpotFileId: string): void {
    this.assertKind('penpot');
    this.put('penpot_file_id', penpotFileId);
  }

  /** 코드 작업의 링크 판 (C): PR · 미리 보기 · 브랜치. 값은 ItemLink.check를 지난 것 */
  link(
    n: number,
    value: { kind: string; url: string; state: string | null },
    by: [ItemRow['by_kind'], string | null],
    note: string,
    now: Date,
  ): void {
    this.assertKind('link');
    this.revise(n, { link: value }, null, by, note, now);
  }

  /**
   * 카드뉴스의 새 판 (W4b, docs/작업장.md 15.2): 서버 브라우저가 찍은 장들의 PNG와 그 슬롯 값.
   * 판의 파일은 첫 장(목록의 미리보기), 크기는 모든 장의 합 (작업 · 회원 한도가 그대로 센다)
   */
  deck(
    n: number,
    template: { versionId: string; width: number; height: number },
    slots: object,
    shots: readonly { hash: string; size: number }[],
    by: [ItemRow['by_kind'], string | null],
    note: string,
    now: Date,
  ): void {
    this.assertKind('card');
    const first = shots[0];
    if (!first) throw new RuleViolation('찍은 장이 없어요').because('card_pages');
    this.revise(
      n,
      {
        blob_hash: first.hash,
        mime: 'image/png',
        bytes: shots.reduce((sum, s) => sum + s.size, 0),
        card_slots: slots,
        template_version_id: template.versionId,
      },
      null,
      by,
      note,
      now,
    );
    const versionId = this.added?.id ?? '';
    this.pages = shots.map((s, i) => ({
      id: BaseEntity.newId(),
      item_version_id: versionId,
      page: i + 1,
      blob_hash: s.hash,
      bytes: s.size,
      width: template.width,
      height: template.height,
      created_at: now,
    }));
  }

  private revise(
    n: number,
    content: Partial<ItemVersionNew>,
    title: string | null,
    by: [ItemRow['by_kind'], string | null],
    note: string,
    now: Date,
  ): void {
    if (note.length > 300) throw new RuleViolation('메모는 300자까지예요').because('item_note');
    // 제목을 다시 적어 결과물 줄을 고친다: version이 올라 같은 판 위의 두 쓰기 중 하나만 통과한다
    this.accept({ title: title ?? this.row.title }, Item.RULES);
    this.added = {
      id: BaseEntity.newId(),
      item_id: this.id,
      n,
      ...content,
      by_kind: by[0],
      by_id: by[1],
      note,
      created_at: now,
    };
    this.record(
      new DomainEvent(Item.VERSIONED, 1, this.row.space_id, {
        roomId: this.row.room_id,
        itemId: this.id,
        n,
        byKind: by[0],
      }),
    );
  }
}
