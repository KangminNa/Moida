import { BaseEntity, type Blob, FileSniff, RuleViolation, TableEntity } from '../../platform';
import type { PageShotNew, PageShotRow } from '../hub.tables';

/** 사진과 함께 온 것 (PageShotUploadInput이 읽는다) */
export type PageShotFacts = Pick<
  PageShotRow,
  'side' | 'path' | 'width' | 'height' | 'wide' | 'status' | 'errors' | 'blocked' | 'more' | 'note'
>;

/** 어디의 사진인가: 찍은 컴퓨터 · 스크립트 · 대화 · 후보 */
export type PageShotPlace = Pick<
  PageShotRow,
  'space_id' | 'hub_id' | 'script_id' | 'chat_id' | 'rival_id'
>;

// 코드 작업이 찍은 화면 사진 한 장 (hub.page_shots, 2026-12-29, docs/허브.md 5d-3장). 고치지 않고, 7일이 지나면 보이지 않는다
export class PageShot extends TableEntity<PageShotRow, PageShotNew> {
  static readonly MAX_BYTES = 2 * 1024 * 1024;
  static readonly DAYS = 7;
  static readonly SIGNAL = 'hub.shot';

  static take(place: PageShotPlace, facts: PageShotFacts, blob: Blob, now: Date): PageShot {
    if (blob.mime !== FileSniff.JPEG)
      throw new RuleViolation('JPEG 사진만 받아요').because('not_image');
    return new PageShot(
      {
        ...place,
        ...facts,
        id: BaseEntity.newId(),
        mime: blob.mime,
        blob_hash: blob.hash,
        created_at: now,
        expires_at: new Date(now.getTime() + PageShot.DAYS * 86_400_000),
      },
      true,
    );
  }

  static restore(row: PageShotRow): PageShot {
    return new PageShot(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }
}
