// set_plan의 답 (2026-11-20 큰 일은 계획 먼저, 2026-12-08 설계 먼저): 서버가 고정한 설계 그대로. 웹은 쓰지 않는다 (MCP 답)

/** 설계의 단계 하나 (2026-12-08 설계 먼저): 누가(역할) · 무엇을 · 왜 · 그 단계의 목표(하위 에이전트가 받는 완료 조건) */
export interface DesignStep {
  role: string | null;
  what: string;
  why: string;
  goal: readonly string[];
}

/** 정한 설계: 완료 조건은 다시 정할 수 없다 (fixed). 맡길 때는 steps의 번호(1부터)를 delegate_task의 step에 */
export class PlanSetView {
  constructor(
    private readonly why: string,
    private readonly design: readonly DesignStep[],
    private readonly steps: readonly string[],
    private readonly criteria: readonly string[],
    private readonly mustNot: readonly string[],
    /** 일 장부 (Moda 2 S4a): 확인한 사실 · 추측 */
    private readonly facts: readonly string[] = [],
    private readonly guesses: readonly string[] = [],
  ) {}

  toJSON() {
    return {
      fixed: true,
      why: this.why,
      steps: this.design.map((s, i) => ({ step: i + 1, ...s })),
      lines: this.steps,
      criteria: this.criteria,
      must_not: this.mustNot,
      facts: this.facts,
      guesses: this.guesses,
    };
  }
}
