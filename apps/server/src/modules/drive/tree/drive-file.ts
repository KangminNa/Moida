import {
  BaseEntity,
  type Blob,
  type ColumnRules,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { FileNew, FileRevisionMadeBy, FileRevisionNew, FileRow } from '../drive.tables';
import { DrivePolicy } from './drive.policy';
import { DriveFileView } from './drive.view';

/** 누가 버전을 만드는가: 관리자 · Moda(그 일, D4) */
export interface DriveEditor {
  by: FileRevisionMadeBy;
  taskId: string | null;
}

// 파일 하나 (drive.files, 파일 D1 2026-12-11). 올린 파일(blob)은 새로 올릴 때마다 버전을 하나 쌓는다 (원칙 2, file_revisions 추가만).
// 줄은 마지막 버전의 이름 · 형식 · 크기 · 파일을 들고, 버전 표가 지난 것을 모두 들고 있다. 휴지통은 표시만 한다
export class DriveFile extends TableEntity<FileRow, FileNew> {
  static readonly CHANGED = 'drive.file.changed';
  static readonly OWNER: DriveEditor = { by: 'owner', taskId: null };

  private static readonly RULES: ColumnRules<FileRow> = {
    name: (value) => DrivePolicy.nameOf(value),
    folder_id: (value) => value,
  };

  /** 올린 파일로 새 파일 (버전 1) */
  static upload(
    spaceId: string,
    requestId: string,
    folderId: string | null,
    name: string,
    blob: Blob,
    mime: string,
    now: Date,
  ): DriveFile {
    const file = new DriveFile(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        request_id: requestId,
        folder_id: null,
        name: '',
        kind: 'blob',
        mime,
        size_bytes: blob.size,
        blob_hash: blob.hash,
        revision: 1,
        version: 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    file.accept({ name, folder_id: folderId }, DriveFile.RULES);
    file.record(file.changed());
    return file;
  }

  static restore(row: FileRow): DriveFile {
    return new DriveFile(row);
  }

  get folderId(): string | null {
    return this.row.folder_id;
  }

  get name(): string {
    return this.row.name;
  }

  get trashed(): boolean {
    return this.row.deleted_at !== null;
  }

  /** 같은 requestId로 다시 보낸 올리기인가: 이름 · 자리 · 내용이 다르면 409 */
  assertResent(folderId: string | null, name: string, hash: string): void {
    if (
      this.row.folder_id !== folderId ||
      this.row.name !== DrivePolicy.nameOf(name) ||
      this.row.blob_hash !== hash
    )
      throw new Conflict('같은 requestId로 다른 파일을 올렸어요').because('request_reused');
  }

  /** 새 버전을 올린다 (이름은 그대로, 형식 · 크기 · 파일은 새것) */
  addRevision(blob: Blob, mime: string, now: Date): void {
    this.assertAlive();
    if (this.row.kind !== 'blob')
      throw new RuleViolation('문서는 편집기에서 버전을 저장해요').because('not_blob');
    this.put('mime', mime);
    this.put('size_bytes', blob.size);
    this.put('blob_hash', blob.hash);
    this.put('revision', this.row.revision + 1);
    this.bump(now);
  }

  /** 이름 · 폴더를 바꾼다. 바뀐 것이 없으면 그대로 (버전은 쌓지 않는다: 이름은 줄의 칸이다) */
  edit(changes: { name?: string; folderId?: string | null }, now: Date): void {
    this.assertAlive();
    const name = changes.name === undefined ? this.row.name : DrivePolicy.nameOf(changes.name);
    const folderId = changes.folderId === undefined ? this.row.folder_id : changes.folderId;
    if (name === this.row.name && folderId === this.row.folder_id) return;
    this.accept({ name, folder_id: folderId }, DriveFile.RULES);
    this.bump(now);
  }

  trash(now: Date): void {
    this.assertAlive();
    this.put('deleted_at', now);
    this.bump(now);
  }

  untrash(now: Date): void {
    if (!this.trashed) throw new RuleViolation('휴지통에 없는 파일이에요').because('not_trashed');
    this.put('deleted_at', null);
    this.bump(now);
  }

  /** 지금 버전을 버전 표의 줄로 (만들기 · 새 버전에서만 부른다) */
  revisionRow(editor: DriveEditor, now: Date): FileRevisionNew {
    const r = this.row;
    return {
      id: BaseEntity.newId(),
      file_id: r.id,
      revision: r.revision,
      name: r.name,
      mime: r.mime,
      size_bytes: r.size_bytes,
      blob_hash: r.blob_hash,
      body_md: null,
      made_by: editor.by,
      made_by_task: editor.taskId,
      created_at: now,
    };
  }

  view(): DriveFileView {
    return new DriveFileView(this.row, DrivePolicy.canInline(this.row.mime));
  }

  private assertAlive(): void {
    if (this.trashed) throw new RuleViolation('휴지통에 있는 파일이에요').because('trashed');
  }

  private bump(now: Date): void {
    this.put('updated_at', now);
    this.record(this.changed());
  }

  private changed(): DomainEvent {
    return new DomainEvent(DriveFile.CHANGED, 1, this.row.space_id, { fileId: this.row.id });
  }
}
