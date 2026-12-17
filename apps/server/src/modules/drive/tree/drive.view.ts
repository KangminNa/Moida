import type { FileRevisionRow, FileRow, FolderRow } from '../drive.tables';

// 파일 D1 (2026-12-11)의 응답 모양. 관리자만 본다

export class DriveFolderView {
  constructor(private readonly r: FolderRow) {}

  toJSON() {
    const r = this.r;
    return {
      id: r.id,
      parentId: r.parent_id,
      name: r.name,
      projectId: r.project_id,
      version: r.version,
      deletedAt: r.deleted_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

export class DriveFileView {
  constructor(
    private readonly r: FileRow,
    /** 미리 보기(새 탭)로 열 수 있는가 (DrivePolicy.canInline) */
    private readonly inline: boolean,
  ) {}

  toJSON() {
    const r = this.r;
    return {
      id: r.id,
      folderId: r.folder_id,
      name: r.name,
      kind: r.kind,
      mime: r.mime,
      size: r.size_bytes,
      canInline: this.inline,
      revision: r.revision,
      version: r.version,
      deletedAt: r.deleted_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

/** 파일의 버전 한 줄 (내용 없이) */
export class DriveRevisionView {
  constructor(private readonly r: FileRevisionRow) {}

  toJSON() {
    const r = this.r;
    return {
      revision: r.revision,
      name: r.name,
      mime: r.mime,
      size: r.size_bytes,
      madeBy: r.made_by,
      note: r.note,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** GET api/drive/files/:id: 파일과 모든 버전(새것부터) */
export class DriveFileDetailView {
  constructor(
    private readonly file: DriveFileView,
    private readonly revisions: readonly DriveRevisionView[],
  ) {}

  toJSON() {
    return { file: this.file.toJSON(), revisions: this.revisions.map((r) => r.toJSON()) };
  }
}

/** GET api/drive/files/:id/doc: 문서와 마지막 버전의 본문(md) · 번호 (D2) */
export class DriveDocView {
  constructor(
    private readonly file: DriveFileView,
    private readonly body: string,
    private readonly revision: number,
  ) {}

  toJSON() {
    return { file: this.file.toJSON(), body: this.body, revision: this.revision };
  }
}

/**
 * MCP drive_read (D4): 파일 하나의 버전과 그 글. 문서는 md, 글자 파일은 480KB까지 그 글,
 * 나머지(그림 · PDF · 큰 파일)는 text가 null이고 까닭(reason: not_text · too_large)이 붙는다
 */
export class DriveReadView {
  constructor(
    private readonly file: DriveFileView,
    private readonly r: FileRevisionRow,
    private readonly text: string | null,
    private readonly reason: 'not_text' | 'too_large' | null,
  ) {}

  toJSON() {
    return {
      file: this.file.toJSON(),
      revision: this.r.revision,
      madeBy: this.r.made_by,
      note: this.r.note,
      text: this.text,
      reason: this.reason,
    };
  }
}

/**
 * GET api/drive: 폴더 하나(null = 맨 위)의 안. path는 맨 위부터 그 폴더까지.
 * projectId로 물었는데 그 프로젝트의 폴더가 없으면 missing
 */
export class DriveListView {
  constructor(
    private readonly folder: FolderRow | null,
    private readonly path: readonly FolderRow[],
    private readonly folders: readonly DriveFolderView[],
    private readonly files: readonly DriveFileView[],
    private readonly missing: boolean,
  ) {}

  toJSON() {
    return {
      folder: this.folder === null ? null : new DriveFolderView(this.folder).toJSON(),
      path: this.path.map((f) => ({ id: f.id, name: f.name })),
      folders: this.folders.map((f) => f.toJSON()),
      files: this.files.map((f) => f.toJSON()),
      missing: this.missing,
    };
  }
}

/** GET api/drive/folders: 보이는 폴더 모두(나무를 그린다)와 쓴 양 · 한도 · 파일 하나의 한도 */
export class DriveTreeView {
  constructor(
    private readonly folders: readonly DriveFolderView[],
    private readonly usedBytes: number,
    private readonly maxBytes: number,
    /** 파일 하나의 한도: 화면이 올리기 전에 막고 적는다 */
    private readonly fileMaxBytes: number,
  ) {}

  toJSON() {
    return {
      folders: this.folders.map((f) => f.toJSON()),
      usedBytes: this.usedBytes,
      maxBytes: this.maxBytes,
      fileMaxBytes: this.fileMaxBytes,
    };
  }
}

/** GET api/drive/trash: 휴지통에 보낸 폴더 · 파일 (보낸 순서, 새것부터) */
export class DriveTrashView {
  constructor(
    private readonly folders: readonly DriveFolderView[],
    private readonly files: readonly DriveFileView[],
  ) {}

  toJSON() {
    return {
      folders: this.folders.map((f) => f.toJSON()),
      files: this.files.map((f) => f.toJSON()),
    };
  }
}

/**
 * 허브로 내려보낼 파일 버전 하나 (H3b hub_file_offer, hub 모듈이 읽는다). 파일은 해시로, 문서는 md 글로.
 * 응답으로 내보내지 않고 hub가 전송 줄을 만들 때만 쓴다
 */
export class DriveBlobView {
  /** 내려받을 이름 (문서는 끝에 .md) */
  readonly name: string;
  readonly mime: string;
  readonly hash: string | null;
  /** 문서의 글 (hash가 null일 때) */
  readonly body: string | null;

  constructor(r: FileRevisionRow, docName: string, docMime: string) {
    const doc = r.blob_hash === null;
    this.name = doc ? docName : r.name;
    this.mime = doc ? docMime : r.mime;
    this.hash = r.blob_hash;
    this.body = doc ? (r.body_md ?? '') : null;
  }

  toJSON() {
    return { name: this.name, mime: this.mime, hash: this.hash };
  }
}
