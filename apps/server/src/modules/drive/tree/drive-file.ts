import {
  BaseEntity,
  type Blob,
  type ColumnRules,
  Conflict,
  DomainEvent,
  Forbidden,
  RuleViolation,
  TableEntity,
  TooLarge,
} from '../../platform';
import type { FileNew, FileRevisionMadeBy, FileRevisionNew, FileRow } from '../drive.tables';
import { DrivePolicy } from './drive.policy';
import { DriveFileView } from './drive.view';

/** 누가 버전을 만드는가: 관리자 · Moda(그 일, D4) · 비추기(F2) */
export interface DriveEditor {
  by: FileRevisionMadeBy;
  taskId: string | null;
}

// 파일 하나 (drive.files, 파일 D1 2026-12-11). 올린 파일(blob)은 새로 올릴 때마다 버전을 하나 쌓는다 (원칙 2, file_revisions 추가만).
// 줄은 마지막 버전의 이름 · 형식 · 크기 · 파일을 들고, 버전 표가 지난 것을 모두 들고 있다. 휴지통은 표시만 한다.
// 문서(doc, D2 2026-12-12)는 파일이 아니라 버전마다 md 본문을 쌓는다: 본문은 줄의 칸이 아니라 이번에 쌓을 버전의 것이다
export class DriveFile extends TableEntity<FileRow, FileNew> {
  static readonly CHANGED = 'drive.file.changed';
  static readonly OWNER: DriveEditor = { by: 'owner', taskId: null };
  /** 프로젝트 파일로 비춘 버전 (F2): 원본 쪽에서 센 바이트라 용량에 세지 않는다 */
  static readonly MIRROR: DriveEditor = { by: 'mirror', taskId: null };

  /** Moda (D4 도구, 2026-12-14부터 에이전트는 Moda 하나): 버전에 그 일이 남는다 */
  static moda(taskId: string): DriveEditor {
    return { by: 'moda', taskId };
  }

  /** 이번에 쌓을 문서 버전의 본문 · 바꾼 것 (문서를 만들거나 저장할 때만) */
  private next: { body: string; note: string | null } | null = null;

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

  /** 새 문서 (버전 1). 콘솔은 빈 글, Moda(D4)는 처음 본문과 함께 */
  static write(
    spaceId: string,
    requestId: string,
    folderId: string | null,
    name: string,
    now: Date,
    body = '',
    note: string | null = null,
  ): DriveFile {
    const file = new DriveFile(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        request_id: requestId,
        folder_id: null,
        name: '',
        kind: 'doc',
        mime: DrivePolicy.DOC_MIME,
        size_bytes: 0,
        blob_hash: null,
        revision: 1,
        version: 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    file.accept({ name, folder_id: folderId }, DriveFile.RULES);
    file.keepBody(body, note);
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

  /** 같은 requestId로 다시 보낸 문서 만들기인가: 문서가 아니거나 이름 · 자리가 다르면 409 */
  assertResentDoc(folderId: string | null, name: string): void {
    if (
      this.row.kind !== 'doc' ||
      this.row.folder_id !== folderId ||
      this.row.name !== DrivePolicy.nameOf(name)
    )
      throw new Conflict('같은 requestId로 다른 것을 만들었어요').because('request_reused');
  }

  /**
   * 문서의 새 버전 (본문 md · 바꾼 것 한 줄). 문서가 아니면 422 not_doc.
   * Moda는 자기가 만든 문서(maker: 버전 1을 만든 쪽)에만 버전을 더한다: 관리자의 문서는 403 owner_file (원칙 3)
   */
  saveDoc(
    body: string,
    note: string | null,
    now: Date,
    editor: DriveEditor = DriveFile.OWNER,
    maker: FileRevisionMadeBy = 'owner',
  ): void {
    this.assertAlive();
    if (this.row.kind !== 'doc')
      throw new RuleViolation('문서가 아니에요. 새 파일로 올려 주세요').because('not_doc');
    if (editor.by === 'moda' && maker !== 'moda')
      throw new Forbidden('owner', '관리자가 만든 문서예요: 새 문서로 안을 내요').because(
        'owner_file',
      );
    this.keepBody(body, note);
    this.put('revision', this.row.revision + 1);
    this.bump(now);
  }

  /** 이번에 쌓을 버전의 본문. 480KB(UTF-8)를 넘으면 413 */
  private keepBody(body: string, note: string | null): void {
    const size = new TextEncoder().encode(body).byteLength;
    if (size > DrivePolicy.DOC_MAX)
      throw new TooLarge(`문서는 ${DrivePolicy.DOC_MAX / 1024}KB까지예요`);
    this.put('size_bytes', size);
    this.next = { body, note };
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
      body_md: r.kind === 'doc' ? (this.next?.body ?? '') : null,
      note: this.next?.note ?? null,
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
