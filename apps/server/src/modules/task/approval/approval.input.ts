import { BaseRequest } from '../../platform';
import type { ApprovalRow } from '../task.tables';

// 결재 입력의 모양. REST(콘솔)는 camelCase, MCP(에이전트)는 다른 도구처럼 snake_case로 받는다.

const VERSION_MAX = 2_147_483_647;

/** request_approval. 요청자·작업은 작업 토큰에서 나온다. MCP 입력은 칸 이름 그대로다 */
export class RequestApprovalInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fields: Pick<
      ApprovalRow,
      'action' | 'target_kind' | 'target_id' | 'target_version' | 'note'
    >,
  ) {
    super();
  }

  /** 능력을 부른 승인 (Moida 2 S1): 동작 · 대상은 등록한 능력이 정한다 (AI가 적지 않는다) */
  static of(
    requestId: string,
    fields: Pick<ApprovalRow, 'action' | 'target_kind' | 'target_id' | 'target_version' | 'note'>,
  ): RequestApprovalInput {
    return new RequestApprovalInput(requestId, fields);
  }

  /** 대상의 지금 버전으로 (ApprovalRetarget.ACTIONS, 2026-12-01) */
  atVersion(version: number): RequestApprovalInput {
    return new RequestApprovalInput(this.requestId, { ...this.fields, target_version: version });
  }

  static from(raw: unknown): RequestApprovalInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new RequestApprovalInput(f.text('request_id', 200), {
          action: f.text('action', 100),
          target_kind: f.text('target_kind', 40),
          target_id: f.uuid('target_id'),
          target_version: f.integer('target_version', 0, VERSION_MAX),
          note: f.optionalText('note', 8000),
        }),
    );
  }
}

/** GET /api/approvals */
export class ListApprovalsInput extends BaseRequest {
  private constructor(
    readonly status: string | null,
    /** 앞 응답의 next */
    readonly cursor: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ListApprovalsInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ListApprovalsInput(
          f.optionalText('status', 20),
          (raw as Record<string, unknown>).cursor ? f.uuid('cursor') : null,
        ),
    );
  }
}

/** 결재 id */
export class ApprovalIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ApprovalIdInput {
    return BaseRequest.read({ id }, (f) => new ApprovalIdInput(f.uuid('id')));
  }
}

/**
 * POST /api/approvals/:id/decide { version, decision, note?, picked?, choice? }. picked는 결과 카드에서 고른 항목 id (비우면 모두),
 * choice는 판단 승인(task.decision)에서 고른 안 (0 추천안, 1~ 다른 안. 비우면 추천안, L3)
 */
export class DecideApprovalInput extends BaseRequest {
  /** 카드 하나에 실리는 항목 수의 한도 */
  private static readonly PICK_MAX = 200;

  private constructor(
    readonly id: string,
    readonly version: number,
    readonly decision: string,
    readonly note: string | null,
    readonly picked: readonly string[] | null,
    readonly choice: number | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): DecideApprovalInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new DecideApprovalInput(
          f.uuid('id'),
          f.version(),
          f.text('decision', 20),
          f.optionalText('note', 8000),
          f.optionalTextList('picked', DecideApprovalInput.PICK_MAX, 40),
          f.optionalInteger('choice', 0, 3),
        ),
    );
  }
}

/**
 * 결재한 동작의 실행 결과. 주제는 묻지 않는다: 어느 모듈의 이벤트든 내용에 `approvalId`와
 * `outcome`('done' · 'failed')을 실으면 결과다 (task는 blog를 모른다, 객체설계 9장).
 * 실패면 `error`에 이유를 적는다.
 */
export class ApprovalResultInput extends BaseRequest {
  private static readonly DONE = 'done';
  private static readonly FAILED = 'failed';
  /** 승인한 것을 같은 작업이 이어서 한다 (플러그인 API 0.8, browser-tabs의 누르기 계획): 작업을 다시 대기열로 */
  private static readonly CONTINUE = 'continue';
  private static readonly OUTCOMES: readonly unknown[] = [
    ApprovalResultInput.DONE,
    ApprovalResultInput.FAILED,
    ApprovalResultInput.CONTINUE,
  ];

  private constructor(
    readonly approvalId: string,
    readonly succeeded: boolean,
    readonly error: string | null,
    readonly continues: boolean,
    /** 승인 뒤 대상만 바뀌어 막혔을 때 그 대상의 지금 버전: 실패로 끝내지 않고 이 버전으로 다시 올린다 (2026-12-01) */
    readonly retarget: number | null,
  ) {
    super();
  }

  /** 결과를 담은 이벤트인가 (task.approval.granted처럼 approvalId만 있는 것은 아니다) */
  static carriedBy(data: Readonly<Record<string, unknown>>): boolean {
    return (
      typeof data.approvalId === 'string' && ApprovalResultInput.OUTCOMES.includes(data.outcome)
    );
  }

  static from(data: Readonly<Record<string, unknown>>): ApprovalResultInput {
    return BaseRequest.read(
      data,
      (f) =>
        new ApprovalResultInput(
          f.uuid('approvalId'),
          data.outcome === ApprovalResultInput.DONE,
          f.optionalText('error', 4000),
          data.outcome === ApprovalResultInput.CONTINUE,
          data.outcome === ApprovalResultInput.FAILED
            ? f.optionalInteger('currentVersion', 0, VERSION_MAX)
            : null,
        ),
    );
  }
}
