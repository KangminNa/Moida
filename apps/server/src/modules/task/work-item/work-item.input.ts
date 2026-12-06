import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { WorkItemRow } from '../task.tables';
import { WorkItem, type WorkItemStep } from './work-item';

// 일감 입력의 모양. 뜻(종류 · 단계 · 주소 형식)은 WorkItem의 RULES와 WorkItemStages가 검사한다.

/** 관리자가 정하는 칸. 칸 하나에 한 줄이다. 보내지 않은 칸은 그대로 */
const COLUMNS: ColumnReaders<WorkItemRow> = {
  title: (f, n) => f.optionalText(n, WorkItem.TITLE_MAX) ?? undefined,
  kind: (f, n) => f.text(n, 20),
  description: (f, n) => f.optionalText(n, WorkItem.DESCRIPTION_MAX) ?? '',
  done_when: (f, n) =>
    f.optionalTextList(n, WorkItem.DONE_WHEN_MAX, WorkItem.DONE_WHEN_LINE_MAX) ?? [],
  /** null · ""은 이슈 떼기 */
  issue_url: (f, n) => f.optionalText(n, WorkItem.ISSUE_URL_MAX),
  stages: (f, n) => f.optionalTextList(n, 7, 20) ?? undefined,
};

/** POST /api/projects/:id/work-items { requestId, title, kind, description?, doneWhen?, issueUrl?, stages?, chatId? }. 같은 requestId는 처음 만든 것 */
export class CreateWorkItemInput extends BaseRequest {
  private constructor(
    readonly projectId: string,
    readonly requestId: string,
    readonly chatId: string | null,
    readonly fields: Partial<Unchecked<WorkItemRow>>,
  ) {
    super();
  }

  static from(projectId: string, raw: unknown): CreateWorkItemInput {
    return BaseRequest.read({ ...(raw as object), projectId }, (f) => {
      const chat = f.optionalText('chatId', 36);
      return new CreateWorkItemInput(
        f.uuid('projectId'),
        f.uuid('requestId'),
        chat === null ? null : f.uuid('chatId'),
        {
          ...f.columns(COLUMNS),
          title: f.text('title', WorkItem.TITLE_MAX),
          kind: f.text('kind', 20),
        },
      );
    });
  }
}

/** PATCH /api/work-items/:id { version, 칸…, status?, stage? }. 본 version을 함께 보낸다 (낙관적 잠금). stage null은 시작 전으로 */
export class UpdateWorkItemInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<WorkItemRow>>,
    readonly move: { status?: string; stage?: string | null },
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateWorkItemInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const status = f.optionalText('status', 20);
      const stage = f.optionalText('stage', 20);
      return new UpdateWorkItemInput(f.uuid('id'), f.version(), f.columns(COLUMNS), {
        ...(status === null ? {} : { status }),
        ...(body.stage === undefined ? {} : { stage }),
      });
    });
  }
}

/** POST /api/work-items/:id/design { version, outputId }: 시안 고르기 카드에서 고른 시안 (P4). 본 version을 함께 보낸다 */
export class PickDesignInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly outputId: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): PickDesignInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new PickDesignInput(f.uuid('id'), f.version(), f.uuid('outputId')),
    );
  }
}

/** GET /api/work-items/:id · MCP work_item { id } */
export class WorkItemIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(raw: unknown): WorkItemIdInput {
    return BaseRequest.read(raw, (f) => new WorkItemIdInput(f.uuid('id')));
  }
}

/** MCP work_items { project_id } */
export class WorkItemProjectInput extends BaseRequest {
  private constructor(readonly projectId: string) {
    super();
  }

  static from(raw: unknown): WorkItemProjectInput {
    return BaseRequest.read(raw, (f) => new WorkItemProjectInput(f.uuid('project_id')));
  }
}

/**
 * MCP work_item_advance { request_id, work_item_id, stages?, to?, done?, note? } (작업 토큰).
 * stages는 비었을 때 한 번, to가 없으면 다음 단계, done은 마지막 단계를 끝냄. note는 배포 승인 카드의 메모
 */
export class AdvanceWorkItemInput extends BaseRequest {
  static readonly NOTE_MAX = 500;

  private constructor(
    readonly requestId: string,
    readonly id: string,
    readonly step: WorkItemStep,
    readonly note: string | null,
  ) {
    super();
  }

  static from(raw: unknown): AdvanceWorkItemInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(raw, (f) => {
      const stages = f.optionalTextList('stages', 7, 20);
      const to = f.optionalText('to', 20);
      return new AdvanceWorkItemInput(
        f.text('request_id', 100),
        f.uuid('work_item_id'),
        {
          ...(stages === null ? {} : { stages }),
          ...(to === null ? {} : { to }),
          ...(body.done === undefined ? {} : { done: f.boolean('done') }),
        },
        f.optionalText('note', AdvanceWorkItemInput.NOTE_MAX),
      );
    });
  }
}

/** 이벤트 task.work_item.requested (C, workshop의 코드 작업이 열림) { requestId, projectId, roomId, title, description? } */
export class WorkItemRequestedInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly projectId: string,
    readonly roomId: string,
    readonly title: string,
    readonly description: string,
  ) {
    super();
  }

  static from(raw: unknown): WorkItemRequestedInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new WorkItemRequestedInput(
          f.text('requestId', 200),
          f.uuid('projectId'),
          f.uuid('roomId'),
          f.text('title', 200),
          f.optionalText('description', 4000) ?? '',
        ),
    );
  }
}
