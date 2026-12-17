import { FileContentInput } from '../../drive';
import { BaseRequest } from '../../platform';

// 옮기기(H3b)의 입력 모양. 이름 규칙 · 크기 · 살아 있는 스크립트인지는 HubTransfer · 서비스가 본다

/** POST api/hub/transfers?script=&name= (허브 앱), 머리글 x-sha256(있으면 받은 내용과 맞춰 본다) · Content-Length */
export class TransferUploadInput extends BaseRequest {
  private constructor(
    readonly scriptId: string,
    readonly name: string,
    readonly sha256: string | null,
    readonly size: number | null,
  ) {
    super();
  }

  static from(query: unknown, headers: Readonly<Record<string, unknown>>): TransferUploadInput {
    const q = (query ?? {}) as Record<string, unknown>;
    const sha = typeof headers['x-sha256'] === 'string' ? headers['x-sha256'] : null;
    const length = Number(headers['content-length']);
    return BaseRequest.read({ script: q.script, name: q.name, sha }, (f) => {
      const sha256 = f.optionalText('sha', 64);
      if (sha256 !== null && !/^[0-9a-f]{64}$/.test(sha256))
        f.reject('sha', 'sha256 16진수 64자여야 해요');
      return new TransferUploadInput(
        f.uuid('script'),
        f.text('name', 1000),
        sha256,
        Number.isSafeInteger(length) ? length : null,
      );
    });
  }
}

/** 옮긴 파일 하나: GET api/hub/transfers/:id, MCP hub_file { transfer_id } */
export class TransferIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): TransferIdInput {
    return BaseRequest.read({ id }, (f) => new TransferIdInput(f.uuid('id')));
  }

  static fromTool(raw: unknown): TransferIdInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      { transfer_id: r.transfer_id },
      (f) => new TransferIdInput(f.uuid('transfer_id')),
    );
  }
}

/** MCP hub_file_keep { request_id, transfer_id, name?, folder_id?, project_id? } */
export class HubFileKeepInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly transferId: string,
    readonly name: string | null,
    readonly folderId: string | null,
    readonly projectId: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): HubFileKeepInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    const fields = {
      requestId: r.request_id,
      transfer_id: r.transfer_id,
      name: r.name,
      folder_id: r.folder_id,
      project_id: r.project_id,
    };
    return BaseRequest.read(fields, (f) => {
      const folderId = r.folder_id === undefined ? null : f.uuid('folder_id');
      const projectId = r.project_id === undefined ? null : f.uuid('project_id');
      if (folderId !== null && projectId !== null)
        f.reject('project_id', 'folder_id와 project_id 중 하나만 주세요');
      return new HubFileKeepInput(
        f.requestId(),
        f.uuid('transfer_id'),
        f.optionalText('name', 255),
        folderId,
        projectId,
      );
    });
  }
}

/** MCP hub_file_offer { request_id, hub_id, drive_file_id, revision? } */
export class HubFileOfferInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly hubId: string,
    readonly file: FileContentInput,
  ) {
    super();
  }

  static fromTool(raw: unknown): HubFileOfferInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    const file = FileContentInput.fromTool({ file_id: r.drive_file_id, revision: r.revision });
    return BaseRequest.read(
      { requestId: r.request_id, hub_id: r.hub_id },
      (f) => new HubFileOfferInput(f.requestId(), f.uuid('hub_id'), file),
    );
  }
}
