import { BaseEntity, Conflict, TableEntity } from '../../platform';
import type { DesignFileNew, DesignFileRow } from '../workshop.tables';

// AI가 그리는 사본 파일 (workshop.design_files, docs/작업장.md 14.7, W3f-1): 결과물(kind penpot)마다 하나,
// 처음 room_design_*을 부를 때 원본의 사본 "<이름> · AI 제안"을 만들어 잇는다. 원본은 AI가 고치지 않는다 (W-D8).
// 사람이 본 파일로 적용하면(K2c) 줄을 닫고, 적용하지 않은 사본은 결과물마다 하나다 (design_files_live)
export class DesignFile extends TableEntity<DesignFileRow, DesignFileNew> {
  static readonly SUFFIX = ' · AI 제안';

  static open(
    fields: { spaceId: string; roomId: string; itemId: string },
    aiFileId: string,
    now: Date,
  ): DesignFile {
    return new DesignFile(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        item_id: fields.itemId,
        ai_file_id: aiFileId,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: DesignFileRow): DesignFile {
    return new DesignFile(row);
  }

  /** 사본의 이름 (Penpot 파일 이름은 250자까지) */
  static nameOf(title: string): string {
    return `${title.slice(0, 200)}${DesignFile.SUFFIX}`;
  }

  get aiFileId(): string {
    return this.row.ai_file_id;
  }

  /** 옛 원본의 이름 (K2c: 지우지 않고 이름만 바꿔 남긴다) */
  static formerName(name: string, now: Date): string {
    return `${name.slice(0, 200)} · 이전 (${now.toISOString().slice(0, 10)})`;
  }

  /**
   * 본 파일로 적용함 (K2c, docs/작업장.md 19.4): 사람(관리자 · 회원)만. 옛 원본(replacedFileId)은 이름만 바꿔 남는다.
   * 줄은 지우지 않고 닫는다: 다음에 AI가 그리면 새 사본 줄이 생긴다
   */
  apply(by: ['owner' | 'member', string | null], replacedFileId: string, now: Date): void {
    if (this.row.applied_at)
      throw new Conflict('이미 적용한 AI 제안이에요').because('penpot_moved');
    this.put('applied_at', now);
    this.put('applied_by_kind', by[0]);
    this.put('applied_by_id', by[1]);
    this.put('replaced_file_id', replacedFileId);
  }
}
