/** 토큰 한 줄: 회차(배정은 null) · 일한 에이전트(없으면 null)와 그 수 */
export interface ChatTokenRow {
  turn: number | null;
  agent_id: string | null;
  agent: string | null;
  tokens: number | string;
}

/** 대화의 토큰 합계와 에이전트별 몫 (O-1, 많은 순) */
export class ChatTokens {
  /** 대화 상세의 usage (예산 몫 빼고): 대화 전체 · 에이전트별, 회차마다 (배정은 대화 합계에만) */
  static usage(rows: readonly ChatTokenRow[]) {
    const turns = [...new Set(rows.flatMap((r) => (r.turn === null ? [] : [r.turn])))];
    return {
      ...ChatTokens.of(rows),
      turns: turns
        .sort((a, b) => a - b)
        .map((turn) => ({ turn, ...ChatTokens.of(rows.filter((r) => r.turn === turn)) })),
    };
  }

  private static of(rows: readonly ChatTokenRow[]) {
    type Share = { agentId: string | null; name: string | null; tokens: number };
    const agents = new Map<string | null, Share>();
    for (const r of rows) {
      const one = agents.get(r.agent_id) ?? { agentId: r.agent_id, name: r.agent, tokens: 0 };
      agents.set(r.agent_id, { ...one, tokens: one.tokens + Number(r.tokens) });
    }
    const list = [...agents.values()].sort((a, b) => b.tokens - a.tokens);
    return { tokens: list.reduce((sum, a) => sum + a.tokens, 0), agents: list };
  }
}
