import type { LineRow, SessionRow } from '../session.tables';

// 당겨 읽기의 답 (S1c). 원본(raw_chunks)은 어디에도 싣지 않는다: 비밀값을 지운 정리본 줄만

/** 규칙 카드 (S1d, AI 없음, docs/세션.md 6장): 고르기용. 이어 읽기는 resumeSeq부터 */
export type SessionCard = {
  firstAsk: string | null;
  lastAsk: string | null;
  lastSummary: string | null;
  filesChanged: string[];
  resumeSeq: number;
};

/** 찾은 세션 한 줄: 세션 정보 + 신호 수 + 찾은 줄 + 규칙 카드 */
export type SessionHitRow = Pick<
  SessionRow,
  | 'id'
  | 'origin'
  | 'tool'
  | 'device_id'
  | 'title'
  | 'cwd'
  | 'branch'
  | 'started_at'
  | 'last_at'
  | 'line_count'
  | 'chat_id'
  | 'parent_id'
  | 'parent_kind'
> & {
  /** 목록의 순서 · 다음 쪽 자리 (마지막 때, 없으면 받은 때) */
  sort_at: Date;
  signals: Record<string, number>;
  hits: Pick<LineRow, 'seq' | 'text'>[];
  card: SessionCard;
};

export class SessionFindView {
  constructor(
    private readonly rows: readonly SessionHitRow[],
    /** 다음 쪽 (화면, S1f). 도구는 쓰지 않는다 */
    private readonly next: string | null = null,
  ) {}

  toJSON() {
    return {
      sessions: this.rows.map((r) => ({
        id: r.id,
        origin: r.origin,
        tool: r.tool,
        deviceId: r.device_id,
        title: r.title,
        cwd: r.cwd,
        branch: r.branch,
        startedAt: r.started_at,
        lastAt: r.last_at,
        lineCount: r.line_count,
        chatId: r.chat_id,
        parentId: r.parent_id,
        parentKind: r.parent_kind,
        signals: r.signals,
        hits: r.hits,
        card: r.card,
      })),
      next: this.next,
    };
  }
}

/** 세션의 목차: 사람 말 · 요약 · 신호 줄의 자리 */
export class SessionOutlineView {
  constructor(
    private readonly session: SessionHitRow,
    private readonly children: readonly Pick<SessionRow, 'id' | 'parent_kind' | 'title'>[],
    private readonly marks: readonly Pick<LineRow, 'seq' | 'at' | 'role' | 'kind' | 'text'>[],
    private readonly more: boolean,
  ) {}

  toJSON() {
    const [session] = new SessionFindView([this.session]).toJSON().sessions;
    return {
      session,
      children: this.children.map((c) => ({ id: c.id, kind: c.parent_kind, title: c.title })),
      marks: this.marks.map((m) => ({
        seq: m.seq,
        at: m.at,
        role: m.role,
        kind: m.kind,
        text: m.text,
      })),
      more: this.more,
    };
  }
}

/** 줄 범위 */
export class SessionLinesView {
  constructor(
    private readonly sessionId: string,
    private readonly lines: readonly Pick<
      LineRow,
      'seq' | 'at' | 'role' | 'kind' | 'tool_name' | 'text' | 'cut'
    >[],
    private readonly nextSeq: number | null,
  ) {}

  toJSON() {
    return {
      sessionId: this.sessionId,
      lines: this.lines.map((l) => ({
        seq: l.seq,
        at: l.at,
        role: l.role,
        kind: l.kind,
        tool: l.tool_name,
        text: l.text,
        cut: l.cut,
      })),
      nextSeq: this.nextSeq,
    };
  }
}
