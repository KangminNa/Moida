import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  APP_FILE_BY_KIND,
  APP_FILE_MIME,
  type AppFileByKind,
  type AppFileNew,
  type AppFileRow,
} from '../community.tables';
import { AppFileView } from './app-file.view';

// 앱이 받은 그림 하나 (community.app_files, S5 남은 일: 칸 종류 file). 파일은 platform BlobStore에 있고 여기는 해시 · 형식 · 크기.
// 표의 file 칸은 이 줄이 있는 해시만 가리킨다 (AppFileRefs). 같은 앱에 같은 내용은 한 줄이다 (다시 올리면 있던 줄)
export class AppFile extends TableEntity<AppFileRow, AppFileNew> {
  /** 그림 하나의 크기 한도 */
  static readonly MAX_BYTES = 5 * 1024 * 1024;
  /** 회원 하나가 앱에 올릴 수 있는 그림 수 */
  static readonly PER_MEMBER = 200;
  /** 형식 → 보관 파일의 확장자 (보관 형식 community/apps/<앱>/files/<해시>.<확장자>, 앱 내보내기 files/) */
  static readonly EXTENSIONS: Readonly<Record<string, string>> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
  };

  /** 받은 파일 (형식은 파일 앞부분으로 알아본 그림만, 크기는 한도 안) */
  static receive(
    spaceId: string,
    appId: string,
    blob: { hash: string; mime: string; size: number },
    by: string,
    memberId: string | null,
    now: Date,
  ): AppFile {
    if (!ValueList.has(APP_FILE_MIME, blob.mime))
      throw new RuleViolation('PNG · JPEG · WebP · GIF 그림만 올릴 수 있어요');
    if (blob.size < 1 || blob.size > AppFile.MAX_BYTES)
      throw new RuleViolation(`그림은 ${AppFile.MAX_BYTES / 1024 / 1024}MB까지예요`);
    if (!ValueList.has(APP_FILE_BY_KIND, by)) throw new RuleViolation(`모르는 쪽이에요: ${by}`);
    if ((by === 'member') !== (memberId !== null))
      throw new RuleViolation('회원이 올린 파일에만 회원이 있어요');
    return new AppFile(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        app_id: appId,
        blob_hash: blob.hash,
        mime: blob.mime,
        size: blob.size,
        by_kind: by as AppFileByKind,
        member_id: memberId,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: AppFileRow): AppFile {
    return new AppFile(row);
  }

  get appId(): string {
    return this.row.app_id;
  }

  get hash(): string {
    return this.row.blob_hash;
  }

  /** 칸에 넣는 값 { hash, mime, size } */
  view(): AppFileView {
    return new AppFileView(this.row);
  }
}
