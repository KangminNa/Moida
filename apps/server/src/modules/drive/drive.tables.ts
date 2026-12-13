// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** drive.doc_drafts */
export interface DocDraftRow {
  id: string;
  file_id: string;
  space_id: string;
  state: Buffer;
  base_revision: number;
  version: number;
  updated_at: Date;
}
export type DocDraftNew = Partial<DocDraftRow> & Pick<DocDraftRow, 'id' | 'file_id' | 'space_id' | 'state'>;

/** drive.file_revisions.made_by (값 목록 CHECK) */
export const FILE_REVISION_MADE_BY = ['owner', 'moda', 'mirror'] as const;
export type FileRevisionMadeBy = (typeof FILE_REVISION_MADE_BY)[number];
/** drive.file_revisions */
export interface FileRevisionRow {
  id: string;
  file_id: string;
  revision: number;
  name: string;
  mime: string;
  size_bytes: number;
  blob_hash: string | null;
  body_md: string | null;
  made_by: FileRevisionMadeBy;
  made_by_task: string | null;
  created_at: Date;
  note: string | null;
}
export type FileRevisionNew = Partial<FileRevisionRow> & Pick<FileRevisionRow, 'id' | 'file_id' | 'revision' | 'name' | 'mime' | 'size_bytes' | 'made_by'>;

/** drive.file_shares */
export interface FileShareRow {
  id: string;
  space_id: string;
  file_id: string;
  revision: number;
  expires_at: Date;
  ended_at: Date | null;
  created_at: Date;
  version: number;
}
export type FileShareNew = Partial<FileShareRow> & Pick<FileShareRow, 'id' | 'space_id' | 'file_id' | 'revision' | 'expires_at'>;

/** drive.file_sources.source_kind (값 목록 CHECK) */
export const FILE_SOURCE_SOURCE_KIND = ['output', 'room_item', 'web_find'] as const;
export type FileSourceSourceKind = (typeof FILE_SOURCE_SOURCE_KIND)[number];
/** drive.file_sources */
export interface FileSourceRow {
  id: string;
  file_id: string;
  space_id: string;
  source_kind: FileSourceSourceKind;
  source_id: string;
  last_n: number;
  detached_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type FileSourceNew = Partial<FileSourceRow> & Pick<FileSourceRow, 'id' | 'file_id' | 'space_id' | 'source_kind' | 'source_id' | 'last_n'>;

/** drive.files.kind (값 목록 CHECK) */
export const FILE_KIND = ['blob', 'doc'] as const;
export type FileKind = (typeof FILE_KIND)[number];
/** drive.files */
export interface FileRow {
  id: string;
  space_id: string;
  request_id: string;
  folder_id: string | null;
  name: string;
  kind: FileKind;
  mime: string;
  size_bytes: number;
  blob_hash: string | null;
  revision: number;
  version: number;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
export type FileNew = Partial<FileRow> & Pick<FileRow, 'id' | 'space_id' | 'request_id' | 'name' | 'kind' | 'mime' | 'size_bytes'>;

/** drive.folders */
export interface FolderRow {
  id: string;
  space_id: string;
  request_id: string;
  parent_id: string | null;
  name: string;
  project_id: string | null;
  version: number;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
export type FolderNew = Partial<FolderRow> & Pick<FolderRow, 'id' | 'space_id' | 'request_id' | 'name'>;
