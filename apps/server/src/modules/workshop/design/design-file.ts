import { BaseEntity, TableEntity } from '../../platform';
import type { DesignFileNew, DesignFileRow } from '../workshop.tables';

// AI가 그리는 사본 파일 (workshop.design_files, docs/작업장.md 14.7, W3f-1): 결과물(kind penpot)마다 하나,
// 처음 room_design_*을 부를 때 원본의 사본 "<이름> · AI 제안"을 만들어 잇는다. 원본은 AI가 고치지 않는다 (W-D8)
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
}
