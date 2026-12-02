import type { AgentRow, AiPriceRow, PlanUsageRow } from '../task.tables';

// 사용량의 읽기 모양. 웹이 `import type`으로 가져온다 (객체설계 6장).
// 표의 칸 중 무엇을 내보내는지는 여기 한 곳에만 적는다.

/**
 * 에이전트 하나의 성적표 (2026-11-20 평가가 남는 팀, AgentRepository.scores): 최근 기간의 판정 · 관리자 결정 · 토큰.
 * judged · first_pass는 같은 대상의 첫 판정 수와 그중 통과, avg_fixes는 판정받은 대상 하나에 고칠 것 판정 수(없으면 null),
 * decided · sent_back은 관리자가 정한 결재 수와 그중 수정 요청 · 반려, tokens_per_done은 끝낸 일 하나에 든 토큰.
 * finished · passed · pass_rate는 주 지표 (Moida 2 S4a, TaskScore): 끝난 일(끝냄 + 실패) · 그중 관리자가 돌려보내지 않고 끝낸 일 ·
 * 그 몫(%, 끝난 일이 적으면 null)
 */
export interface AgentScoreRow {
  agent_id: string;
  judged: number;
  first_pass: number;
  avg_fixes: number | null;
  decided: number;
  sent_back: number;
  done: number;
  finished: number;
  passed: number;
  pass_rate: number | null;
  tokens_per_done: number | null;
}

/** 에이전트 하나의 토큰 사용량과 한도 */
export class AgentUsageView {
  constructor(
    private readonly row: Readonly<AgentRow>,
    /** 지난 5시간에 쓴 토큰 */
    private readonly fiveHourTokens: number,
    /** 이번 달에 쓴 토큰 */
    private readonly monthTokens: number,
    /** 새 일을 쉬는 중인가. 저장하지 않고 읽을 때 계산한다 */
    private readonly holding: boolean,
  ) {}

  /** 최근 기간의 성적표 (팀 화면, 2026-11-20). 없으면 null로 내보낸다 */
  private score: Readonly<AgentScoreRow> | null = null;
  private scoreDays = 0;

  withScore(score: Readonly<AgentScoreRow> | null, days: number): this {
    this.score = score;
    this.scoreDays = days;
    return this;
  }

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: r.name,
      /** 대표인가 (화면은 "이름 (대표)"로 보여 준다, 2026-11-24. 대표는 에이전트 목록에 없다) */
      lead: r.lead,
      fiveHourTokens: this.fiveHourTokens,
      monthTokens: this.monthTokens,
      fiveHourLimit: r.five_hour_limit,
      monthlyLimit: r.monthly_limit,
      planStopPercent: r.plan_stop_percent,
      holding: this.holding,
      scorecard: this.scorecard(),
    };
  }

  private scorecard() {
    const s = this.score;
    if (s === null) return null;
    return {
      days: this.scoreDays,
      judged: s.judged,
      firstPass: s.first_pass,
      avgFixes: s.avg_fixes,
      decided: s.decided,
      sentBack: s.sent_back,
      done: s.done,
      finished: s.finished,
      passed: s.passed,
      passRate: s.pass_rate,
      tokensPerDone: s.tokens_per_done,
    };
  }
}

/** 구독 사용률 창 하나. percent와 resetsAt이 null이면 확인 전이다 (본 적 없거나 초기화 시각이 지남) */
export class PlanWindowView {
  constructor(
    private readonly tool: string,
    private readonly window: string,
    /** 러너가 본 값. 본 적 없으면 null */
    private readonly row: Readonly<PlanUsageRow> | null,
    /** 초기화 시각 전인가 */
    private readonly valid: boolean,
  ) {}

  toJSON() {
    const valid = this.valid ? this.row : null;
    return {
      tool: this.tool,
      window: this.window,
      percent: valid?.percent ?? null,
      resetsAt: valid?.resets_at.toISOString() ?? null,
      seenAt: this.row?.seen_at.toISOString() ?? null,
    };
  }
}

/** 묶음의 비용 합 (RunCost.total): API 키(실제 비용 추정) · 구독(참고) · 비용을 모르는 실행 수. 돈은 USD micros */
export interface CostTotal {
  runs: number;
  apiKeyMicros: number;
  subscriptionMicros: number;
  unpricedRuns: number;
}

/** 비용 합 하나의 화면 모양 (USD). 구독 비용은 정액 구독의 "API였다면" 참고값이다 */
export function costJson(total: Readonly<CostTotal>) {
  return {
    runs: total.runs,
    apiKeyUsd: total.apiKeyMicros / 1_000_000,
    subscriptionUsd: total.subscriptionMicros / 1_000_000,
    unpricedRuns: total.unpricedRuns,
  };
}

/** 엔진 · 로그인 방식 하나의 비용 */
export class EngineCostView {
  constructor(
    private readonly tool: string,
    private readonly method: string,
    private readonly total: Readonly<CostTotal>,
  ) {}

  toJSON() {
    return { tool: this.tool, method: this.method, ...costJson(this.total) };
  }
}

/** 에이전트 하나의 비용 (에이전트 없는 일은 agentId · name이 null) */
export class AgentCostView {
  constructor(
    private readonly agentId: string | null,
    private readonly name: string | null,
    private readonly total: Readonly<CostTotal>,
  ) {}

  toJSON() {
    return { agentId: this.agentId, name: this.name, ...costJson(this.total) };
  }
}

/** 이번 달의 비용 (2026-12-01): 합계 · 엔진과 방식별 · 에이전트별, 가격을 넣은 줄 수 */
export class CostView {
  constructor(
    private readonly since: Date,
    private readonly total: Readonly<CostTotal>,
    private readonly byEngine: readonly EngineCostView[],
    private readonly byAgent: readonly AgentCostView[],
    private readonly priced: number,
  ) {}

  toJSON() {
    return {
      since: this.since.toISOString(),
      ...costJson(this.total),
      byEngine: this.byEngine.map((l) => l.toJSON()),
      byAgent: this.byAgent.map((l) => l.toJSON()),
      /** 가격표에 넣은 줄 수 (0이면 화면이 가격을 넣으라고 알린다) */
      prices: this.priced,
    };
  }
}

/** GET /api/usage/chats/:id (2026-12-01): 대화의 일이 쓴 비용, 합계와 회차마다 */
export class ChatCostView {
  constructor(
    private readonly total: Readonly<CostTotal>,
    private readonly turns: readonly (readonly [number, Readonly<CostTotal>])[],
  ) {}

  toJSON() {
    return {
      ...costJson(this.total),
      turns: this.turns.map(([turn, total]) => ({ turn, ...costJson(total) })),
    };
  }
}

/** 가격표 한 줄: 토큰 100만 개의 USD */
export class AiPriceView {
  constructor(private readonly row: Readonly<AiPriceRow>) {}

  toJSON() {
    const r = this.row;
    return {
      tool: r.tool,
      model: r.model,
      input: r.input_micros / 1_000_000,
      output: r.output_micros / 1_000_000,
      cacheRead: r.cache_read_micros / 1_000_000,
      cacheWrite: r.cache_write_micros / 1_000_000,
      version: r.version,
    };
  }
}

/** GET /api/ai/prices */
export class AiPriceListView {
  constructor(private readonly rows: readonly AiPriceRow[]) {}

  toJSON() {
    return { prices: this.rows.map((r) => new AiPriceView(r).toJSON()) };
  }
}

/** 홈의 사용량 */
export class UsageView {
  constructor(
    private readonly agents: readonly AgentUsageView[],
    private readonly plan: readonly PlanWindowView[],
    /** 이번 달 비용 (2026-12-01) */
    private readonly cost: CostView | null = null,
  ) {}

  toJSON() {
    return {
      agents: this.agents.map((a) => a.toJSON()),
      plan: this.plan.map((p) => p.toJSON()),
      cost: this.cost?.toJSON() ?? null,
    };
  }
}
