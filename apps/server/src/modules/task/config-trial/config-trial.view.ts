import type { AgentRow, ConfigTrialRow } from '../task.tables';

// 설정 견주기의 응답 모양 (docs/운영.md 13.5 P7). 콘솔(camelCase, 설정 › 에이전트 › 견주기)과 능력 task_trial_propose의 답이 같은 줄을 본다

/** 견주기 한 줄과 함께 읽는 칸: 대상 에이전트의 이름 */
export interface ConfigTrialListRow extends ConfigTrialRow {
  agent_name: string | null;
}

/** 견주기 한 줄 */
export class ConfigTrialView {
  constructor(
    private readonly row: Readonly<ConfigTrialRow>,
    private readonly agentName: string | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      agentId: r.agent_id,
      agentName: this.agentName,
      candidate: r.candidate,
      current: r.current,
      reason: r.reason,
      proposedBy: r.proposed_by,
      status: r.status,
      costMargin: r.cost_margin,
      /** golden { passK { new, now } (%), tokens { new, now }, costOk, won } · pilot { pilot, now } (한 번에 통과한 몫 %) */
      result: r.result,
      note: r.note,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      startedAt: r.started_at?.toISOString() ?? null,
      pilotStartedAt: r.pilot_started_at?.toISOString() ?? null,
      decidedAt: r.decided_at?.toISOString() ?? null,
    };
  }
}

/** 견줄 수 있는 것 (화면의 만들기 칸) */
type TrialChoices = {
  agents: readonly Pick<AgentRow, 'id' | 'name' | 'tool' | 'model' | 'external_tools'>[];
  engines: readonly string[];
  connectors: readonly string[];
  prompts: readonly { revision: number; note: string; active: boolean }[];
};

export class ConfigTrialListView {
  constructor(
    private readonly trials: readonly ConfigTrialView[],
    private readonly choices: TrialChoices,
    /** 규칙: 골든 과제마다 돌리는 수 · 시범 몫(%) · 기본 비용 여유(%) */
    private readonly rules: { k: number; share: number; margin: number },
  ) {}

  toJSON() {
    const c = this.choices;
    return {
      rules: this.rules,
      choices: {
        agents: c.agents.map((a) => ({
          id: a.id,
          name: a.name,
          tool: a.tool,
          model: a.model,
          connectors: [...a.external_tools],
        })),
        engines: [...c.engines],
        connectors: [...c.connectors],
        prompts: c.prompts.map((p) => ({ ...p })),
      },
      trials: this.trials.map((t) => t.toJSON()),
    };
  }
}
