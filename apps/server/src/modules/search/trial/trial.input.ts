import { BaseRequest, type RequestFields } from '../../platform';

// 견주기 입력 (docs/검색.md 13c). 모양만 보고, 규칙 값 · 가중치 칸은 Trial(RuleValues · Weights)이 본다

/** 견주기 한 벌의 칸 (관리자 · 제안 일이 같은 모양) */
function trialFields(f: RequestFields, names: { add: string; retire: string }) {
  const addRules = f.nestedList(names.add, 20).map((r) => ({
    kind: r.text('kind', 20),
    term: r.text('term', 120),
    value: r.optionalRecord('value'),
  }));
  const retire = f.optionalTextList(names.retire, 20, 36) ?? [];
  if (
    retire.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
  )
    f.reject(names.retire, '규칙 id는 UUID 형식이어야 해요');
  const weights = f.optionalRecord('weights');
  return {
    addRules,
    retireRuleIds: retire,
    weights: Object.keys(weights).length === 0 ? null : weights,
    why: f.text('why', 500),
  };
}

/** 관리자의 견주기 (POST api/search/trials { requestId, addRules, retireRuleIds, weights?, why, skipPilot? }) */
export class OpenTrialInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly fields: ReturnType<typeof trialFields>,
    readonly skipPilot: boolean,
  ) {
    super();
  }

  static from(raw: unknown): OpenTrialInput {
    const source = { skipPilot: false, ...(raw as Record<string, unknown>) };
    return BaseRequest.read(
      source,
      (f) =>
        new OpenTrialInput(
          f.text('requestId', 200),
          trialFields(f, { add: 'addRules', retire: 'retireRuleIds' }),
          f.boolean('skipPilot'),
        ),
    );
  }
}

/** 제안 일의 견주기 (MCP propose_search_trial { run_id, add_rules, retire_rule_ids, weights?, why }) */
export class ProposeTrialInput extends BaseRequest {
  private constructor(
    readonly runId: string,
    readonly fields: ReturnType<typeof trialFields>,
  ) {
    super();
  }

  static from(raw: unknown): ProposeTrialInput {
    // 내리기만 · 더하기만인 제안도 받는다 (빠진 목록은 빈 목록)
    const source = { add_rules: [], ...(raw as Record<string, unknown>) };
    return BaseRequest.read(
      source,
      (f) =>
        new ProposeTrialInput(
          f.uuid('run_id'),
          trialFields(f, { add: 'add_rules', retire: 'retire_rule_ids' }),
        ),
    );
  }
}

/** 반영 · 버리기 (POST api/search/trials/:id/adopt · drop { version }) */
export class TrialDecideInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): TrialDecideInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new TrialDecideInput(f.uuid('id'), f.version()),
    );
  }
}

/** 견주기 하나 (GET api/search/trials/:id) */
export class TrialIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): TrialIdInput {
    return BaseRequest.read({ id }, (f) => new TrialIdInput(f.uuid('id')));
  }
}
