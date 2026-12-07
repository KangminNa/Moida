import { BaseRequest } from '../../platform';
import { WorkItemSpec } from './work-item-spec';

// 설계서 입력의 모양. 길이 · 빈 글의 뜻은 WorkItemSpec.write가 본다.

/** MCP work_item_spec { request_id, work_item_id, body, base_revision } */
export class WriteWorkItemSpecInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly workItemId: string,
    readonly body: string,
    /** 본 마지막 판 (처음이면 0): 다르면 409 */
    readonly baseRevision: number,
  ) {
    super();
  }

  static from(raw: unknown): WriteWorkItemSpecInput {
    return BaseRequest.read(raw, (f) => {
      return new WriteWorkItemSpecInput(
        f.text('request_id', 100),
        f.uuid('work_item_id'),
        f.text('body', WorkItemSpec.BODY_MAX),
        f.integer('base_revision', 0, 100_000),
      );
    });
  }
}

/** POST /api/work-items/:id/specs { requestId, body, baseRevision } (관리자) */
export class PostWorkItemSpecInput extends BaseRequest {
  private constructor(
    readonly workItemId: string,
    readonly requestId: string,
    readonly body: string,
    readonly baseRevision: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): PostWorkItemSpecInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      return new PostWorkItemSpecInput(
        f.uuid('id'),
        f.uuid('requestId'),
        f.text('body', WorkItemSpec.BODY_MAX),
        f.integer('baseRevision', 0, 100_000),
      );
    });
  }
}
