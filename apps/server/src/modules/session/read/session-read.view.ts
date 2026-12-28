import type {
  LineRow,
  SessionRow,
  TurnRow,
  TurnTargetKind,
  TurnTargetVerb,
} from '../session.tables';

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
  | 'owner_id'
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
  /** 대상으로 찾았을 때 그 대상에 손댄 회차 (C1, 세션마다 최근 3개) */
  turns: { n: number; ask: string | null; at: Date | null }[];
};

/** 회차의 대상 하나 (같은 대상의 동사를 모은 것) */
type TurnTargetSum = { kind: TurnTargetKind; key: string; verbs: TurnTargetVerb[]; failed: number };

/** 목차의 회차 (C1): 사실 + 읽을 때 정한 판정 */
export type TurnOutlineRow = Pick<
  TurnRow,
  'n' | 'seq_from' | 'seq_to' | 'start_at' | 'end_at' | 'ask' | 'decision' | 'errors'
> & { targets: TurnTargetSum[]; state: string; why: string };

/** 목차에 싣는 이어진 세션 (C2) */
type RelatedHeadRow = {
  session_id: string;
  title: string | null;
  last_at: Date | null;
  reasons: string[];
};

/** 대상 이력의 한 줄 (C1): 그 대상에 손댄 회차 하나 */
export type TrailEventRow = Pick<TurnRow, 'session_id' | 'n' | 'ask'> & {
  at: Date | null;
  title: string | null;
  /** 누구의 세션인지. 혼자 쓰면 null (A1) */
  person: string | null;
  verbs: TurnTargetVerb[];
  failed: number;
  state: string;
  why: string;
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
        /** 올린 팀원 (O5a). null이면 관리자 */
        ownerId: r.owner_id ?? null,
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
        turns: r.turns,
      })),
      next: this.next,
    };
  }
}

/** 모인 세션의 폴더 (O5a, 첫 초대 전 확인). 폴더를 모르는 세션은 cwd null */
export class SessionFoldersView {
  constructor(private readonly rows: readonly { cwd: string | null; sessions: number }[]) {}

  toJSON() {
    return {
      sessions: this.rows.reduce((sum, r) => sum + r.sessions, 0),
      folders: this.rows.map((r) => ({ cwd: r.cwd, sessions: r.sessions })),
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
    private readonly turns: readonly TurnOutlineRow[] = [],
    /** 이어진 세션 (C2, 위 5개) */
    private readonly related: readonly RelatedHeadRow[] = [],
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
      turns: this.turns.map((t) => ({
        n: t.n,
        from: t.seq_from,
        to: t.seq_to,
        startAt: t.start_at,
        endAt: t.end_at,
        ask: t.ask,
        decision: t.decision,
        errors: t.errors,
        state: t.state,
        why: t.why,
        targets: t.targets.slice(0, 5),
      })),
      related: this.related.map((r) => ({
        sessionId: r.session_id,
        title: r.title,
        lastAt: r.last_at,
        reasons: r.reasons,
      })),
    };
  }
}

/** 도구의 세션 번호로 찾은 세션 (허브.md 5p-4) */
export class SessionSourceView {
  constructor(private readonly id: string | null) {}

  toJSON() {
    return { id: this.id };
  }
}

/** 대상 하나의 이력 (C1, session_trail) */
export class SessionTrailView {
  constructor(
    private readonly target: string,
    private readonly events: readonly TrailEventRow[],
  ) {}

  toJSON() {
    return {
      target: this.target,
      events: this.events.map((e) => ({
        at: e.at,
        sessionId: e.session_id,
        title: e.title,
        person: e.person,
        n: e.n,
        verbs: e.verbs,
        failed: e.failed > 0,
        ask: e.ask,
        state: e.state,
        why: e.why,
      })),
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
    private readonly person: string | null,
  ) {}

  /** 읽은 줄의 범위 (C2의 본 기록). 줄이 없으면 null */
  get span(): { from: number; to: number } | null {
    const first = this.lines[0];
    const last = this.lines[this.lines.length - 1];
    return first && last ? { from: first.seq, to: last.seq } : null;
  }

  toJSON() {
    return {
      sessionId: this.sessionId,
      person: this.person,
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
