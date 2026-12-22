import type { SessionTool } from '../session.tables';

// 붙인 세션의 답 (F3, docs/세션.md 11장)

/** 붙인 회차 하나. mark: 안 맞음(misfit) · 그 세션을 보내지 않음(withhold) */
export type SharedPickRow = {
  sessionId: string;
  n: number;
  title: string | null;
  ask: string | null;
  at: string | null;
  mark: 'misfit' | 'withhold' | null;
};
/** 붙인 일 하나: 사람의 질문과 붙인 회차들 */
export type SharedPlanRow = {
  id: string;
  created_at: Date;
  client_session: string;
  request: string;
  picks: SharedPickRow[];
};

/** MCP session_shared: 이 기기가 최근에 붙인 것과 30일 성적 (앱의 세션 탭) */
export class SessionSharedView {
  constructor(
    private readonly rows: readonly SharedPlanRow[],
    private readonly stats: { turns: number; misfits: number },
  ) {}

  toJSON() {
    return {
      items: this.rows.map((r) => ({
        planId: r.id,
        at: r.created_at,
        tool: r.client_session.slice(0, r.client_session.indexOf(':')) as SessionTool,
        request: r.request,
        // 막은 세션의 글은 기기에 다시 주지 않는다. 무엇을 막았는지 알게 제목만
        picks: r.picks.map((p) => ({ ...p, ask: p.mark === 'withhold' ? null : p.ask })),
      })),
      stats: this.stats,
    };
  }
}

/** 사람의 AI 도구에 보내지 않는 세션 하나 */
export type WithheldRow = {
  session_id: string;
  title: string | null;
  tool: SessionTool;
  at: Date;
};

/** GET api/sessions/withheld · POST api/sessions/share-undo의 답 */
export class SessionWithheldView {
  constructor(private readonly rows: readonly WithheldRow[]) {}

  toJSON() {
    return {
      sessions: this.rows.map((r) => ({
        sessionId: r.session_id,
        title: r.title,
        tool: r.tool,
        at: r.at,
      })),
    };
  }
}
