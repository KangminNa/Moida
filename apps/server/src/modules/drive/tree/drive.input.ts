import { BaseRequest, type Blob, type RequestFields } from '../../platform';
import { DrivePolicy } from './drive.policy';

// 파일 D1 입력의 모양. 뜻(이름 규칙 · 깊이 · 고리 · 겹침)은 엔티티 · DrivePolicy · 서비스가 본다.

/** 폴더 자리: null · ""은 맨 위, 그 밖은 uuid */
function placeOf(f: RequestFields, name: string): string | null {
  return f.optionalText(name, 36) === null ? null : f.uuid(name);
}

/** 자리를 바꾸는가: 보내지 않았으면 undefined (그대로), null이면 맨 위로 */
function movedTo(raw: unknown, f: RequestFields, name: string): string | null | undefined {
  return typeof raw === 'object' && raw !== null && name in raw ? placeOf(f, name) : undefined;
}

/** GET api/drive?folderId= | ?projectId= (둘 다 없으면 맨 위) */
export class DriveListInput extends BaseRequest {
  private constructor(
    readonly folderId: string | null,
    readonly projectId: string | null,
  ) {
    super();
  }

  static from(query: unknown): DriveListInput {
    return BaseRequest.read(
      query,
      (f) => new DriveListInput(placeOf(f, 'folderId'), placeOf(f, 'projectId')),
    );
  }
}

/** MCP drive { folder_id?, project_id?, query? } (D4). query가 있으면 자리 대신 이름으로 찾는다 */
export class DriveFindInput extends BaseRequest {
  static readonly QUERY_MAX = 100;

  private constructor(
    readonly place: DriveListInput,
    readonly query: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): DriveFindInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    const place = DriveListInput.from({ folderId: r.folder_id, projectId: r.project_id });
    return BaseRequest.read(
      { query: r.query },
      (f) =>
        new DriveFindInput(
          place,
          f.optionalText('query', DriveFindInput.QUERY_MAX)?.trim() || null,
        ),
    );
  }
}

/** POST api/drive/folders { requestId, parentId?, name, projectId? }. 같은 requestId는 처음 만든 것 */
export class CreateFolderInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly parentId: string | null,
    readonly name: string,
    readonly projectId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): CreateFolderInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateFolderInput(
          f.requestId(),
          placeOf(f, 'parentId'),
          f.text('name', DrivePolicy.NAME_MAX * 2),
          placeOf(f, 'projectId'),
        ),
    );
  }
}

/** PATCH api/drive/folders/:id { version, name?, parentId? } · PATCH api/drive/files/:id { version, name?, folderId? } */
export class EditPlaceInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly name: string | undefined,
    readonly placeId: string | null | undefined,
  ) {
    super();
  }

  static folder(id: string, raw: unknown): EditPlaceInput {
    return EditPlaceInput.parse(id, raw, 'parentId');
  }

  static file(id: string, raw: unknown): EditPlaceInput {
    return EditPlaceInput.parse(id, raw, 'folderId');
  }

  private static parse(id: string, raw: unknown, place: string): EditPlaceInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new EditPlaceInput(
          f.uuid('id'),
          f.version(),
          f.optionalText('name', DrivePolicy.NAME_MAX * 2) ?? undefined,
          movedTo(raw, f, place),
        ),
    );
  }
}

/** POST api/drive/files?folderId=&name=&requestId= (본문은 파일 그대로) */
export class UploadFileInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly folderId: string | null,
    readonly name: string,
  ) {
    super();
  }

  static from(query: unknown): UploadFileInput {
    return BaseRequest.read(
      query,
      (f) =>
        new UploadFileInput(
          f.requestId(),
          placeOf(f, 'folderId'),
          f.text('name', DrivePolicy.NAME_MAX * 2),
        ),
    );
  }
}

/** POST api/drive/docs { requestId, folderId?, name } (빈 문서, D2) */
export class CreateDocInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly folderId: string | null,
    readonly name: string,
  ) {
    super();
  }

  static from(raw: unknown): CreateDocInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateDocInput(
          f.requestId(),
          placeOf(f, 'folderId'),
          f.text('name', DrivePolicy.NAME_MAX * 2),
        ),
    );
  }
}

/** POST api/drive/files/:id/doc-revisions { version, body, note? } (본문은 비어도 된다, 크기는 엔티티가 본다) */
export class SaveDocInput extends BaseRequest {
  /** 바꾼 것 한 줄의 한도 (표의 CHECK와 같다) */
  static readonly NOTE_MAX = 300;

  private constructor(
    readonly id: string,
    readonly version: number,
    readonly body: string,
    readonly note: string | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): SaveDocInput {
    const body = (raw as Record<string, unknown> | null)?.body;
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new SaveDocInput(
          f.uuid('id'),
          f.version(),
          body === '' ? '' : f.text('body', DrivePolicy.DOC_MAX),
          f.optionalText('note', SaveDocInput.NOTE_MAX)?.trim() || null,
        ),
    );
  }
}

/** POST api/drive/files/:id/revisions?version= (본문은 파일 그대로) */
export class ReviseFileInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, query: unknown): ReviseFileInput {
    const raw = query as Record<string, unknown>;
    return BaseRequest.read(
      { id, version: Number(raw?.version) },
      (f) => new ReviseFileInput(f.uuid('id'), f.version()),
    );
  }
}

/** GET api/drive/files/:id/content?rev=&inline=1 (rev 없으면 마지막 버전) */
export class FileContentInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly revision: number | null,
    readonly inline: boolean,
  ) {
    super();
  }

  static from(id: string, query: unknown): FileContentInput {
    const raw = (query ?? {}) as Record<string, unknown>;
    const rev = raw.rev === undefined || raw.rev === '' ? null : Number(raw.rev);
    return BaseRequest.read(
      { id, rev },
      (f) =>
        new FileContentInput(
          f.uuid('id'),
          f.optionalInteger('rev', 1, 2_147_483_647),
          raw.inline === '1',
        ),
    );
  }

  /** MCP drive_read { file_id, revision? } (D4) */
  static fromTool(raw: unknown): FileContentInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      { id: r.file_id, rev: r.revision ?? null },
      (f) => new FileContentInput(f.uuid('id'), f.optionalInteger('rev', 1, 2_147_483_647), false),
    );
  }
}

/**
 * MCP drive_put (D4): file_id가 없으면 새 문서(name 필수, folder_id · project_id로 자리), 있으면 그 문서에 새 버전(base_version 필수).
 * 본문은 비어도 된다 (크기는 엔티티가 본다)
 */
export class PutDocInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly target: { id: string; version: number } | null,
    readonly place: DriveListInput,
    readonly name: string | null,
    readonly body: string,
    readonly note: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): PutDocInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    const place = DriveListInput.from({ folderId: r.folder_id, projectId: r.project_id });
    const fields = {
      requestId: r.request_id,
      id: r.file_id,
      version: r.base_version,
      name: r.name,
      body: r.body,
      note: r.note,
    };
    return BaseRequest.read(fields, (f) => {
      const body = r.body === '' ? '' : f.text('body', DrivePolicy.DOC_MAX);
      const note = f.optionalText('note', SaveDocInput.NOTE_MAX)?.trim() || null;
      const target = r.file_id === undefined ? null : { id: f.uuid('id'), version: f.version() };
      const name = target === null ? f.text('name', DrivePolicy.NAME_MAX * 2) : null;
      return new PutDocInput(f.requestId(), target, place, name, body, note);
    });
  }
}

/**
 * 허브에서 받은 파일을 Moda의 파일로 남기기 (H3b hub_file_keep, hub 모듈이 만든다).
 * 파일은 이미 BlobStore에 있다. 이름 규칙 · 자리는 DrivePolicy · 서비스가 본다
 */
export class AdoptFileInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly place: DriveListInput,
    readonly name: string,
    readonly blob: Blob,
  ) {
    super();
  }

  static of(
    raw: { requestId: string; folderId: string | null; projectId: string | null; name: string },
    blob: Blob,
  ): AdoptFileInput {
    const place = DriveListInput.from({ folderId: raw.folderId, projectId: raw.projectId });
    return BaseRequest.read(
      raw,
      (f) =>
        new AdoptFileInput(f.requestId(), place, f.text('name', DrivePolicy.NAME_MAX * 2), blob),
    );
  }
}
