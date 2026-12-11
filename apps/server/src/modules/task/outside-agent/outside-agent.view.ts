import type { AgentRow, OutsideAgentRow } from '../task.tables';

// 바깥 에이전트의 응답 모양 (2026-12-11 O1, 관리자만). 길은 Query가 OutsideRoute.pathOf로 정해 넘긴다

/** 바깥 에이전트 줄과 함께 읽는 에이전트의 칸 · 최근 24시간에 맡은 수 */
export type OutsideAgentLine = OutsideAgentRow &
  Pick<AgentRow, 'name' | 'tool' | 'status'> & { used: number };

export class OutsideAgentView {
  constructor(
    private readonly row: Readonly<OutsideAgentLine>,
    private readonly path: { kind: string; ref: string } | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      agentId: r.agent_id,
      name: r.name,
      tool: r.tool,
      status: r.status,
      service: r.service,
      apiConnectorId: r.api_connector_id,
      externalToolId: r.external_tool_id,
      siteId: r.site_id,
      browserOn: r.browser_on,
      privateRefs: r.private_refs,
      dailyMax: r.daily_max,
      used: r.used,
      /** 지금 쓸 길 (API → MCP → 브라우저). 없으면 null: 맡기지 못한다 */
      path: this.path,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

export class OutsideAgentListView {
  constructor(private readonly items: readonly OutsideAgentView[]) {}

  toJSON() {
    return { items: this.items.map((v) => v.toJSON()) };
  }
}
