import type { TurnRow, UseVia } from '../session.tables';

// context 계획 C2 · C3a의 답 (docs/세션.md 10장). 고른 회차 · 그 까닭과, 러너가 지시문에 그대로 붙이는 묶음 글

/** 고른 회차 하나: 회차의 사실 + 세션 제목 + 읽을 때 정한 판정 · 점수 */
export type PlanPickRow = Pick<
  TurnRow,
  'session_id' | 'n' | 'seq_from' | 'seq_to' | 'ask' | 'decision'
> & {
  title: string | null;
  at: Date | null;
  state: string | null;
  score: number;
  why: string[];
  /** 질문과 바로 맞음(direct) · 관계로만 닿음(spread, C3a) */
  via: 'direct' | 'spread';
  /** 퍼짐을 준 씨앗 회차와 관계 (C3a) */
  link: { session_id: string; n: number; kind: string } | null;
  /** 같은 드문 대상을 나중에 다시 쓴 회차 (C3a) */
  stale_by: { session_id: string; n: number } | null;
};

/** ⓪ 신호: 질문에서 읽은 것과 Moda가 늘린 것 */
export type PlanSignals = {
  terms: string[];
  targets: string[];
  window: { since: Date; until: Date } | null;
  cwd: string | null;
};

export class SessionPlanView {
  /** 묶음 글의 끝 (러너가 지시문에 붙이는 길이) */
  static readonly TEXT_MAX = 3000;
  private static readonly CUT = 160;

  constructor(
    private readonly signals: PlanSignals,
    private readonly picks: readonly PlanPickRow[],
    /** 점수는 있었지만 잘린 회차 수 */
    private readonly more: number,
    /** 기록한 계획 (작업 토큰만). 사람의 AI 도구 · 기록 안 함이면 null */
    private readonly planId: string | null = null,
  ) {}

  /** 기록한 뒤의 같은 답 */
  recorded(planId: string): SessionPlanView {
    return new SessionPlanView(this.signals, this.picks, this.more, planId);
  }

  toJSON() {
    return {
      planId: this.planId,
      signals: this.signals,
      picks: this.picks.map((p) => ({
        sessionId: p.session_id,
        title: p.title,
        n: p.n,
        from: p.seq_from,
        to: p.seq_to,
        at: p.at,
        ask: p.ask,
        decision: p.decision,
        state: p.state,
        score: Math.round(p.score * 100) / 100,
        why: p.why,
        via: p.via,
        link: p.link && { sessionId: p.link.session_id, n: p.link.n, edge: p.link.kind },
        staleBy: p.stale_by && { sessionId: p.stale_by.session_id, n: p.stale_by.n },
      })),
      more: this.more,
      text: this.text(),
    };
  }

  /** 지시문에 붙이는 묶음: 회차마다 한 덩이, 3000자까지. 비면 빈 글 (러너가 건너뛴다) */
  private text(): string {
    if (this.picks.length === 0) return '';
    const cut = (s: string | null) => {
      const one = (s ?? '').replace(/\s+/g, ' ').trim();
      return one.length > SessionPlanView.CUT ? `${one.slice(0, SessionPlanView.CUT)}…` : one;
    };
    const out: string[] = [];
    let size = 0;
    for (const p of this.picks) {
      const day = p.at ? p.at.toISOString().slice(0, 10) : '날짜 모름';
      const block = [
        `- ${cut(p.title) || '제목 없음'} · 회차 ${p.n} (${day}, ${p.state ?? 'open'}) session_id=${p.session_id} from=${p.seq_from}`,
        p.ask ? `  물음: ${cut(p.ask)}` : null,
        p.decision ? `  결론: ${cut(p.decision)}` : null,
        p.stale_by
          ? `  나중에 바뀜 → session_id=${p.stale_by.session_id} 회차 ${p.stale_by.n}`
          : null,
        `  까닭: ${p.why.join(', ')}`,
      ]
        .filter(Boolean)
        .join('\n');
      if (size + block.length + 1 > SessionPlanView.TEXT_MAX) break;
      out.push(block);
      size += block.length + 1;
    }
    return out.join('\n');
  }
}

/** 이어진 세션 하나 (C2 · C3a): 부모·자식(parent) · 같은 대화(chat) · 함께 읽힘(read) · 같은 드문 대상 · 비슷한 질문(ask:) */
export type RelatedRow = {
  session_id: string;
  title: string | null;
  last_at: Date | null;
  score: number;
  /** 'parent' · 'chat' · 'read', "file:a.ts" 같은 겹친 대상, "ask:배포 · 캐시" (5개까지) */
  reasons: string[];
};

export class SessionRelatedView {
  constructor(
    private readonly sessionId: string,
    private readonly rows: readonly RelatedRow[],
  ) {}

  toJSON() {
    return {
      sessionId: this.sessionId,
      related: this.rows.map((r) => ({
        sessionId: r.session_id,
        title: r.title,
        lastAt: r.last_at,
        score: Math.round(r.score * 100) / 100,
        reasons: r.reasons,
      })),
    };
  }
}

/** 대화 하나에서 고른 계획 · 본 구간 (GET api/sessions/uses) */
export type PlanLogRow = { id: string; created_at: Date; request: string; picks: unknown };
export type UseLogRow = {
  session_id: string;
  title: string | null;
  seq_from: number;
  seq_to: number;
  via: UseVia;
  at: Date;
};

export class SessionUsesView {
  constructor(
    private readonly plans: readonly PlanLogRow[],
    private readonly uses: readonly UseLogRow[],
  ) {}

  toJSON() {
    return {
      plans: this.plans.map((p) => ({
        id: p.id,
        at: p.created_at,
        request: p.request,
        picks: p.picks,
      })),
      uses: this.uses.map((u) => ({
        sessionId: u.session_id,
        title: u.title,
        from: u.seq_from,
        to: u.seq_to,
        via: u.via,
        at: u.at,
      })),
    };
  }
}
