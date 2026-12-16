import {
  BaseRequest,
  type ColumnReaders,
  type RequestFields,
  type Unchecked,
} from '../../platform';
import type { AgentRow } from '../task.tables';

// 에이전트 입력의 모양. 뜻(도구 이름)은 Agent가 검사한다. 권한은 받지 않는다 (2026-11-21: 모든 에이전트가 같은 권한)

const LIMIT_MAX = Number.MAX_SAFE_INTEGER;

/** 주인이 정하는 칸. 칸 하나에 한 줄이다. 보내지 않은 칸은 그대로, 한도에 null을 보내면 한도를 없앤다 */
const COLUMNS: ColumnReaders<AgentRow> = {
  name: (f, n) => f.optionalText(n, 200) ?? undefined,
  role: (f, n) => f.optionalText(n, 4000) ?? '',
  tool: (f, n) => f.optionalText(n, 40) ?? undefined,
  approval_actions: (f, n) => f.optionalTextList(n, 20, 100) ?? undefined,
  monthly_limit: (f, n) => f.optionalInteger(n, 1, LIMIT_MAX),
  five_hour_limit: (f, n) => f.optionalInteger(n, 1, LIMIT_MAX),
  plan_stop_percent: (f, n) => f.optionalInteger(n, 1, 100),
  model: (f, n) => f.optionalText(n, 80) ?? '',
  effort: (f, n) => f.optionalText(n, 10) ?? '',
  external_tools: (f, n) => f.optionalTextList(n, 10, 30) ?? undefined,
  /** 전달 전 검토에서 고치는 횟수 (대표만, 2026-11-29). 범위는 AgentLead.rounds가 본다 */
  review_rounds: (f, n) => f.optionalInteger(n, 1, 100) ?? undefined,
  /** 요청 하나의 예산 (대표만, 2026-12-08): 분 · 토큰 · 실행 수. 범위는 TurnBudget.check가 본다 */
  turn_minutes: (f, n) => f.optionalInteger(n, 1, 100_000) ?? undefined,
  turn_tokens: (f, n) => f.optionalInteger(n, 1, 100_000_000) ?? undefined,
  turn_runs: (f, n) => f.optionalInteger(n, 1, 100_000) ?? undefined,
  /** 자동 모드 (대표만, 2026-12-14): 켜면 Moda가 프리셋 MCP · 읽기 API 붙이기도 승인한다 */
  auto_approve: (f, n) => f.boolean(n),
};

/** 러너 고르기는 없앴다 (R7, 2026-12-16): 옛 화면이 보내면 조용히 버리지 않고 400 */
function noRunner(f: RequestFields, raw: unknown): void {
  if ('runnerId' in ((raw ?? {}) as Record<string, unknown>))
    f.reject('runnerId', '러너는 고르지 않아요');
}

/** 검토자 짝: 칸이 없으면 그대로(undefined), null이면 뺀다 (2차 2단계) */
function reviewerOf(f: RequestFields, raw: unknown): string | null | undefined {
  const body = (raw ?? {}) as Record<string, unknown>;
  if (!('reviewerId' in body)) return undefined;
  return body.reviewerId === null ? null : f.uuid('reviewerId');
}

/** POST /api/agents. 같은 requestId는 처음 만든 에이전트를 돌려준다 */
export class CreateAgentInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fields: Partial<Unchecked<AgentRow>>,
  ) {
    super();
  }

  /** 이름과 도구는 꼭 있어야 한다. 앞의 세 칸을 먼저 읽어 틀린 칸이 칸 순서대로 모인다 */
  static from(raw: unknown): CreateAgentInput {
    return BaseRequest.read(raw, (f) => {
      const requestId = f.requestId();
      const name = f.text('name', 200);
      const role = f.optionalText('role', 4000) ?? '';
      const tool = f.text('tool', 40);
      const fields = { ...f.columns(COLUMNS), name, role, tool };
      noRunner(f, raw);
      return new CreateAgentInput(requestId, fields);
    });
  }
}

/** GET /api/agents?deleted=1: 휴지통의 에이전트만 */
export class ListAgentsInput extends BaseRequest {
  private constructor(readonly deleted: boolean) {
    super();
  }

  static from(raw: unknown): ListAgentsInput {
    return new ListAgentsInput((raw as Record<string, unknown> | null)?.deleted === '1');
  }
}

/** POST /api/agents/:id/delete { version } */
export class DeleteAgentInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): DeleteAgentInput {
    const body = { ...(raw as object), id } as Record<string, unknown>;
    return BaseRequest.read(body, (f) => new DeleteAgentInput(f.uuid('id'), f.version()));
  }
}

/** PATCH /api/agents/:id. reviewerId에 null이면 검토자 없음 */
export class UpdateAgentInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<AgentRow>>,
    readonly reviewerId: string | null | undefined,
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateAgentInput {
    const body = { ...(raw as object), id };
    return BaseRequest.read(body, (f) => {
      noRunner(f, body);
      return new UpdateAgentInput(
        f.uuid('id'),
        f.version(),
        f.columns(COLUMNS),
        reviewerOf(f, body),
      );
    });
  }
}
