import type { PlanMarkRow, PlanPrefChoose, TurnRow, UseVia } from '../session.tables';

// context 계획 C2 · C3a · C3b의 답 (docs/세션.md 10장). 고른 회차 · 까닭 · 칸 · 단계와, 러너가 지시문에 그대로 붙이는 묶음 글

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
  /** 질문과 바로 맞음(direct) · 관계로만 닿음(spread, C3a) · 사람이 넣음(pin, C4a) · 빠른 모델이 고름(choose, C5a) */
  via: 'direct' | 'spread' | 'pin' | 'choose';
  /** 빠른 모델이 정한 칸 (C5a) */
  role?: 'now' | 'decided' | 'ref';
  /** 퍼짐을 준 씨앗 회차와 관계 (C3a) */
  link: { session_id: string; n: number; kind: string } | null;
  /** 같은 드문 대상을 나중에 다시 쓴 회차 (C3a) */
  stale_by: { session_id: string; n: number } | null;
  /** 묶음의 칸 · 단계 (C3b, 긴 답 full은 C4b). 예산 밖으로 빠졌으면 level null */
  section: 'now' | 'decided' | 'similar' | 'ref';
  level: 'full' | 'raw' | 'summary' | 'card' | null;
};

/** ⓪ 신호: 질문에서 읽은 것과 Moda가 늘린 것 */
export type PlanSignals = {
  /** 고른 방법: 점수 · 빠른 모델 (C5a) */
  by: PlanPrefChoose;
  terms: string[];
  targets: string[];
  window: { since: Date; until: Date } | null;
  cwd: string | null;
  /** 말 → 대상 사전으로 더한 대상 (C3c, "사전: 결제 → file:src/pay.ts") */
  lexicon: string[];
  /** 사람이 넣은 것 · 뺀 것 (C4a, "<session_id>" 또는 "<session_id>#<n>") */
  pins: string[];
  drops: string[];
};

/** 칸 이름 (C3b) */
type Section = 'now' | 'decided' | 'similar' | 'ref';
/** 묶음의 일 종류 · 예산 · 몫 (C3c: 배운 몫이면 learned). 빠른 모델이 고른 계획은 몫을 쓰지 않는다(null, C4b) */
export type PlanPackRow = {
  for: string;
  budget: number;
  shares: Record<Section, number> | null;
  learned: boolean;
};

export class SessionPlanView {
  constructor(
    private readonly signals: PlanSignals,
    private readonly picks: readonly PlanPickRow[],
    /** 점수는 있었지만 잘린 회차 수 */
    private readonly more: number,
    /** 러너가 지시문에 붙이는 묶음 글 (칸 · 예산, C3b). 비면 빈 글 (러너가 건너뛴다) */
    private readonly text: string,
    /** 일 종류 · 글자 예산 · 칸 몫 */
    private readonly pack: PlanPackRow,
    /** 기록한 계획 (작업 토큰만). 사람의 AI 도구 · 기록 안 함이면 null */
    private readonly planId: string | null = null,
  ) {}

  /** 기록한 뒤의 같은 답 */
  recorded(planId: string): SessionPlanView {
    return new SessionPlanView(this.signals, this.picks, this.more, this.text, this.pack, planId);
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
        section: p.section,
        level: p.level,
      })),
      more: this.more,
      pack: this.pack,
      text: this.text,
    };
  }
}

/** 계획 성적 (C3c, GET api/sessions/plan-stats): 칸마다 넣음 · 읽힘 · 비율 · 기본 몫 · 지금 몫, 놓친 읽기, 사전 */
export type PlanStatsRow = {
  kind: string;
  plans: number;
  learned: boolean;
  sections: {
    section: Section;
    placed: number;
    read: number;
    /** 넣었는데 사람이 뺀 회차 (C4a) */
    dropped: number;
    rate: number;
    base: number;
    share: number;
  }[];
  reads: { total: number; missed: number; outside: number };
  lexicon: { word: string; target: string; lift: number; both: number }[];
  /** 지금 고르는 방법과 방법마다의 성적 (C5a) */
  choose: PlanPrefChoose;
  methods: PlanMethodRow[];
  /** 묶음의 글자 예산 (C4b) */
  budget: PlanBudgetStats;
};

/** 지금 예산 · 기본 · 고를 수 있는 값, 지금 예산으로 묶은 계획 수와 그중 모자랐던 수, 올릴 값 (C4b) */
export type PlanBudgetStats = {
  now: number;
  base: number;
  steps: number[];
  plans: number;
  short: number;
  suggest: number | null;
};

/** 고르는 방법 하나의 성적: 계획 수 · 볼 것이 없다고 한 수 · 넣은 회차 · 그중 읽힌 것 · 묶음 밖에서 읽은 수 */
export type PlanMethodRow = {
  by: PlanPrefChoose;
  plans: number;
  empty: number;
  placed: number;
  read: number;
  extra: number;
};

export class SessionPlanStatsView {
  constructor(private readonly row: PlanStatsRow) {}

  toJSON() {
    const r = this.row;
    return {
      for: r.kind,
      plans: r.plans,
      learned: r.learned,
      sections: r.sections.map((s) => ({ ...s, rate: Math.round(s.rate * 100) / 100 })),
      reads: r.reads,
      lexicon: r.lexicon,
      choose: r.choose,
      methods: r.methods,
      budget: r.budget,
    };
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
export type PlanLogRow = {
  id: string;
  created_at: Date;
  request: string;
  reading: string | null;
} & {
  picks: unknown;
};
export type UseLogRow = {
  session_id: string;
  title: string | null;
  seq_from: number;
  seq_to: number;
  via: UseVia;
  at: Date;
};
/** 대화에 지금 걸린 고치기 (C4a, SessionMarkQuery.ofChat) */
export type MarkLogRow = Pick<PlanMarkRow, 'session_id' | 'n' | 'mark' | 'created_at'> & {
  title: string | null;
};

export class SessionUsesView {
  constructor(
    private readonly plans: readonly PlanLogRow[],
    private readonly uses: readonly UseLogRow[],
    private readonly marks: readonly MarkLogRow[],
  ) {}

  toJSON() {
    return {
      plans: this.plans.map((p) => ({
        id: p.id,
        at: p.created_at,
        request: p.request,
        // 앞 대화로 푼 뜻 (Q1). 앞 대화가 없었거나 점수로 골랐으면 null
        reading: p.reading,
        // 계획 때 SessionPlanView.toJSON의 picks를 그대로 남겼다 (session-plan.ts)
        picks: p.picks as ReturnType<SessionPlanView['toJSON']>['picks'],
      })),
      uses: this.uses.map((u) => ({
        sessionId: u.session_id,
        title: u.title,
        from: u.seq_from,
        to: u.seq_to,
        via: u.via,
        at: u.at,
      })),
      marks: this.marks.map((m) => ({
        sessionId: m.session_id,
        n: m.n,
        title: m.title,
        mark: m.mark as 'drop' | 'pin',
        at: m.created_at,
      })),
    };
  }
}
