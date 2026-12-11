import {
  BaseRequest,
  type ColumnReaders,
  type RequestFields,
  type Unchecked,
} from '../../platform';
import { CreateAgentInput } from '../agent/agent.input';
import type { OutsideAgentRow } from '../task.tables';

// 바깥 에이전트 입력의 모양 (2026-12-11 O1). 뜻(서비스 이름 · 하루 한도 · 브라우저 스위치)은 OutsideAgent가 본다

/** 비울 수 있는 id 칸: 보내지 않으면 그대로, null이면 비운다 */
const idOrNull = (f: RequestFields, n: string) =>
  f.optionalText(n, 36) === null ? null : f.uuid(n);

/** 관리자가 정하는 칸 */
const COLUMNS: ColumnReaders<OutsideAgentRow> = {
  api_connector_id: idOrNull,
  external_tool_id: idOrNull,
  site_id: idOrNull,
  browser_on: (f, n) => f.boolean(n),
  private_refs: (f, n) => f.boolean(n),
  daily_max: (f, n) => f.integer(n, 1, 200),
};

/**
 * POST api/outside-agents { requestId, name, tool, role?, service, apiConnectorId?, externalToolId?, siteId?, browserOn?,
 * privateRefs?, dailyMax? }. 에이전트 한 줄(이름 · AI 도구: 어댑터가 깨졌을 때 대신 조작하는 엔진)과 함께 만든다
 */
export class CreateOutsideAgentInput extends BaseRequest {
  private constructor(
    readonly agent: CreateAgentInput,
    readonly service: string,
    readonly changes: Partial<Unchecked<OutsideAgentRow>>,
  ) {
    super();
  }

  get requestId(): string {
    return this.agent.requestId;
  }

  static from(raw: unknown): CreateOutsideAgentInput {
    const agent = CreateAgentInput.from(raw);
    return BaseRequest.read(
      raw,
      (f) => new CreateOutsideAgentInput(agent, f.text('service', 40), f.columns(COLUMNS)),
    );
  }
}

/** PATCH api/outside-agents/:id { version, …칸 } */
export class UpdateOutsideAgentInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<OutsideAgentRow>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): UpdateOutsideAgentInput {
    const body = { ...(raw as object), id };
    return BaseRequest.read(
      body,
      (f) => new UpdateOutsideAgentInput(f.uuid('id'), f.version(), f.columns(COLUMNS)),
    );
  }
}
