import { BaseEntity, TableEntity } from '../../platform';
import type { FileSourceNew, FileSourceRow, FileSourceSourceKind } from '../drive.tables';

// 비춘 파일의 원본 (drive.file_sources, F2 2026-12-12): 원본(결과물 · 작업 결과물) 하나 = 파일 하나.
// 원본의 새 버전만 더하고(last_n), 관리자가 그 파일에 버전을 올리면 그 뒤로는 비추지 않는다 (detached_at, 원칙 3)
export class FileSource extends TableEntity<FileSourceRow, FileSourceNew> {
  static open(
    spaceId: string,
    fileId: string,
    kind: FileSourceSourceKind,
    sourceId: string,
    n: number,
    now: Date,
  ): FileSource {
    return new FileSource(
      {
        id: BaseEntity.newId(),
        file_id: fileId,
        space_id: spaceId,
        source_kind: kind,
        source_id: sourceId,
        last_n: n,
        detached_at: null,
        created_at: now,
        updated_at: now,
        version: 1,
      },
      true,
    );
  }

  static restore(row: FileSourceRow): FileSource {
    return new FileSource(row);
  }

  get fileId(): string {
    return this.row.file_id;
  }

  /** 이 원본 버전을 더할 차례인가 (멈추지 않았고 마지막으로 비춘 것보다 새것) */
  wants(n: number): boolean {
    return this.row.detached_at === null && n > this.row.last_n;
  }

  advance(n: number, now: Date): void {
    this.put('last_n', n);
    this.put('updated_at', now);
  }

  /** 관리자가 손댔다: 더는 비추지 않는다 */
  detach(now: Date): void {
    if (this.row.detached_at !== null) return;
    this.put('detached_at', now);
    this.put('updated_at', now);
  }
}
