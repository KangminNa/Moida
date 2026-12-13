import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { FileShareNew, FileShareRow } from '../drive.tables';

// 파일 공유 링크 하나 (drive.file_shares, 2026-12-13). 관리자가 파일의 버전 하나를 로그인 없이 볼 수 있게 기간을 정해 연다.
// 버전은 만든 때의 것으로 고정한다 (뒤에 올라온 버전은 사람이 새 링크를 만들어야 나간다, 원칙 7).
// 기간은 1 · 7 · 30일 중 하나. 끄면 바로 닫히고 다시 열지 않는다 (새로 만든다). 토큰은 저장하지 않는다 (platform ShareLink)
export class FileShare extends TableEntity<FileShareRow, FileShareNew> {
  static readonly DAYS: readonly number[] = [1, 7, 30];
  private static readonly DAY_MS = 86_400_000;

  static open(
    spaceId: string,
    fileId: string,
    revision: number,
    days: number,
    now: Date,
  ): FileShare {
    if (!FileShare.DAYS.includes(days))
      throw new RuleViolation(`기간은 ${FileShare.DAYS.join(' · ')}일 중 하나예요`).because(
        'share_days',
      );
    return new FileShare(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        file_id: fileId,
        revision,
        expires_at: new Date(now.getTime() + days * FileShare.DAY_MS),
        created_at: now,
      },
      true,
    );
  }

  static restore(row: FileShareRow): FileShare {
    return new FileShare(row);
  }

  /** 끈다. 이미 꺼졌으면 그대로 (기간이 지난 링크도 끌 수 있다) */
  end(now: Date): void {
    if (this.row.ended_at === null || this.row.ended_at === undefined) this.put('ended_at', now);
  }
}
