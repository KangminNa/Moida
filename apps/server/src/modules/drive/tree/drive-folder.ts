import {
  BaseEntity,
  type ColumnRules,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { FolderNew, FolderRow } from '../drive.tables';
import { DrivePolicy } from './drive.policy';
import { DriveFolderView } from './drive.view';

// 폴더 하나 (drive.folders, 파일 D1 2026-12-11). 이름 · 위치를 바꾸고 휴지통으로 보내고 되살린다.
// 휴지통은 표시만 한다 (영구 삭제 없음): 폴더가 휴지통에 가면 그 안은 줄을 그대로 둔 채 함께 숨는다.
// 같은 폴더 안의 이름 겹침 · 깊이 · 고리는 나무 전체를 봐야 해서 서비스가 저장소에 묻고 여기의 메서드로 정한다
export class DriveFolder extends TableEntity<FolderRow, FolderNew> {
  static readonly CHANGED = 'drive.folder.changed';

  private static readonly RULES: ColumnRules<FolderRow> = {
    name: (value) => DrivePolicy.nameOf(value),
    parent_id: (value) => value,
  };

  static open(
    spaceId: string,
    requestId: string,
    parentId: string | null,
    name: string,
    projectId: string | null,
    now: Date,
  ): DriveFolder {
    const folder = new DriveFolder(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        request_id: requestId,
        parent_id: null,
        name: '',
        project_id: projectId,
        version: 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    folder.accept({ name, parent_id: parentId }, DriveFolder.RULES);
    folder.record(folder.changed());
    return folder;
  }

  static restore(row: FolderRow): DriveFolder {
    return new DriveFolder(row);
  }

  get name(): string {
    return this.row.name;
  }

  get parentId(): string | null {
    return this.row.parent_id;
  }

  get trashed(): boolean {
    return this.row.deleted_at !== null;
  }

  /** 같은 requestId로 다시 보낸 만들기인가: 이름이나 자리가 다르면 409 */
  assertResent(parentId: string | null, name: string): void {
    if (this.row.parent_id !== parentId || this.row.name !== DrivePolicy.nameOf(name))
      throw new Conflict('같은 requestId로 다른 폴더를 만들었어요').because('request_reused');
  }

  /**
   * 이름 · 자리를 바꾼다. 새 자리의 조상 목록(맨 위부터)과 이 폴더 아래의 높이(자기 포함)를 받아
   * 자기 아래로 옮기기(고리)와 깊이를 본다
   */
  edit(
    changes: { name?: string; parentId?: string | null },
    ancestors: readonly string[],
    height: number,
    now: Date,
  ): void {
    this.assertAlive();
    if (changes.parentId !== undefined && changes.parentId !== this.row.parent_id) {
      if (changes.parentId === this.row.id || ancestors.includes(this.row.id))
        throw new RuleViolation('폴더를 자기 안으로 옮길 수 없어요').because('cycle');
      DrivePolicy.assertDepth(ancestors.length + height);
    }
    const name = changes.name === undefined ? this.row.name : DrivePolicy.nameOf(changes.name);
    const parentId = changes.parentId === undefined ? this.row.parent_id : changes.parentId;
    if (name === this.row.name && parentId === this.row.parent_id) return;
    this.accept({ name, parent_id: parentId }, DriveFolder.RULES);
    this.bump(now);
  }

  trash(now: Date): void {
    this.assertAlive();
    this.put('deleted_at', now);
    this.bump(now);
  }

  untrash(now: Date): void {
    if (!this.trashed) throw new RuleViolation('휴지통에 없는 폴더예요').because('not_trashed');
    this.put('deleted_at', null);
    this.bump(now);
  }

  view(): DriveFolderView {
    return new DriveFolderView(this.row);
  }

  private assertAlive(): void {
    if (this.trashed) throw new RuleViolation('휴지통에 있는 폴더예요').because('trashed');
  }

  private bump(now: Date): void {
    this.put('updated_at', now);
    this.record(this.changed());
  }

  private changed(): DomainEvent {
    return new DomainEvent(DriveFolder.CHANGED, 1, this.row.space_id, { folderId: this.row.id });
  }
}
