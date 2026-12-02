import type {
  SkillRevisionRow,
  SkillRow,
  SkillUseSource,
  TaskRunSkillSource,
} from '../task.tables';

// 콘솔 "스킬" 메뉴의 응답 (주인만). 저장소 판은 서버 이미지의 skills/, 콘솔 판은 task.skill_revisions다.

/** 스킬 버전 하나의 성적 (SkillQuery가 task_runs · tasks · approvals · task_events를 모은 줄) */
export interface SkillScoreRow {
  source: TaskRunSkillSource | null;
  revision: number | null;
  hash: string | null;
  tasks: number;
  done: number;
  failed: number;
  first_pass: number;
  avg_fixes: number | null;
  avg_runs: number | null;
  tokens_per_done: number | null;
  last_used: Date;
}

/** 스킬 버전 성적표의 한 줄 (끝난 일이 적으면 settled가 false: 화면이 "판단 보류"로 보인다) */
export class SkillScoreView {
  constructor(
    private readonly row: Readonly<SkillScoreRow>,
    private readonly settled: boolean,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      source: r.source,
      revision: r.revision,
      hash: r.hash,
      tasks: r.tasks,
      done: r.done,
      failed: r.failed,
      /** 수정 요청 · 반려 없이 한 번에 끝낸 일 */
      firstPass: r.first_pass,
      /** 일 하나에 관리자가 고쳐 달라거나 반려한 평균 횟수 */
      avgFixes: r.avg_fixes,
      /** 일 하나의 평균 실행 수 (다시 빌림 · 승인 뒤 이어서 · 대표의 깨움 포함) */
      avgRuns: r.avg_runs,
      tokensPerDone: r.tokens_per_done,
      lastUsed: r.last_used.toISOString(),
      settled: this.settled,
    };
  }
}

/** 스킬 목록의 한 줄 */
export class SkillSummaryView {
  constructor(
    private readonly name: string,
    private readonly description: string,
    /** 키우는 역할 (SKILL.md 앞부분의 moida-roles, 비면 모든 역할, 2026-11-28) */
    private readonly roles: readonly string[],
    /** 콘솔 판을 쓰고 있으면 그 줄. 없거나 저장소 판을 쓰면 null */
    private readonly row: Readonly<SkillRow> | null,
    /** 지금 쓰는 판의 해시 */
    private readonly hash: string,
    /** 콘솔 판을 쓰는데, 그 판을 만든 뒤 저장소 판이 바뀌었는가 (배포로) */
    private readonly repoChanged: boolean,
    /** 저장소 판이 있는가 (에이전트가 만들어 받아들인 스킬은 없다) */
    private readonly hasRepo: boolean,
  ) {}

  toJSON() {
    const active = this.row?.active_revision ?? null;
    return {
      name: this.name,
      description: this.description,
      roles: [...this.roles],
      source: active === null ? 'repo' : 'console',
      revision: active,
      revisions: this.row?.revisions ?? 0,
      hash: this.hash,
      repoChanged: this.repoChanged,
      hasRepo: this.hasRepo,
      retired: (this.row?.retired_at ?? null) !== null,
      /** 시범 중인 판 (Moda 2 S4c, 일의 일부만 이 판으로). 없으면 null */
      pilotRevision: this.row?.pilot_revision ?? null,
      version: this.row?.version ?? 0,
    };
  }
}

export class SkillListView {
  constructor(private readonly skills: readonly SkillSummaryView[]) {}

  toJSON() {
    return { skills: this.skills.map((s) => s.toJSON()) };
  }
}

/** 판 목록의 한 줄 (파일은 싣지 않는다) */
export class SkillRevisionItemView {
  constructor(private readonly row: Readonly<SkillRevisionRow>) {}

  toJSON() {
    const r = this.row;
    return {
      revision: r.revision,
      hash: r.hash,
      basedOn: r.based_on,
      note: r.note,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 판 하나 (파일까지) */
export class SkillRevisionView {
  constructor(private readonly row: Readonly<SkillRevisionRow>) {}

  toJSON() {
    return {
      ...new SkillRevisionItemView(this.row).toJSON(),
      files: this.row.files as Record<string, string>,
    };
  }
}

/** 스킬 하나: 지금 쓰는 판, 저장소 판(없으면 null), 콘솔 판 목록. version은 다음에 고칠 때 보낸다 (콘솔 판이 아직 없으면 0) */
export class SkillDetailView {
  constructor(
    private readonly summary: SkillSummaryView,
    /** 지금 쓰는 판의 파일 */
    private readonly files: Readonly<Record<string, string>>,
    private readonly repo: { hash: string; files: Readonly<Record<string, string>> } | null,
    private readonly revisions: readonly Readonly<SkillRevisionRow>[],
    /** 버전마다의 성적 (최근 쓴 버전부터, 2026-11-24) */
    private readonly scores: readonly SkillScoreView[] = [],
    /** 성적표의 기간 (일) · 비율을 보이는 끝난 일의 최소 수 */
    private readonly scoreRule = { days: 0, minFinished: 0 },
    /** 역할마다 · 버전마다의 점수 (2026-11-28 역할마다 스킬을 키운다) */
    private readonly roleScores: readonly SkillVersionScoreView[] = [],
  ) {}

  toJSON() {
    return {
      ...this.summary.toJSON(),
      files: this.files,
      repo: this.repo,
      revisionList: this.revisions.map((r) => new SkillRevisionItemView(r).toJSON()),
      scores: this.scores.map((s) => s.toJSON()),
      scoreDays: this.scoreRule.days,
      scoreMinFinished: this.scoreRule.minFinished,
      roleScores: this.roleScores.map((s) => s.toJSON()),
    };
  }
}

/** 판을 쌓거나 쓸 판을 옮긴 뒤 */
export class SkillSavedView {
  constructor(private readonly row: Readonly<SkillRow>) {}

  toJSON() {
    const r = this.row;
    return {
      name: r.name,
      source: r.active_revision === null ? 'repo' : 'console',
      revision: r.active_revision,
      revisions: r.revisions,
      retired: r.retired_at !== null,
      version: r.version,
    };
  }
}

// 역할마다 스킬을 키우기 (2026-11-28): 스킬 × 역할 × 버전의 점수. 스킬 메뉴(역할마다)와 에이전트 화면(GET api/skill-roles/:role)이 같은 줄을 쓴다

/** 에이전트가 고를 수 있는 스킬 하나 (저장소 판 위에 콘솔 판을 얹은 지금 판) */
export interface SkillCandidate {
  name: string;
  description: string;
  /** 키우는 역할 (SKILL.md 앞부분의 moida-roles). 비면 모든 역할 */
  roles: readonly string[];
  retired: boolean;
}

/** 스킬 × 역할 × 버전의 점수 한 줄 (SkillUseQuery.scores: 일 종류의 기본 스킬로 돈 일과 use_skill로 고른 일) */
export interface SkillRoleScoreRow {
  skill: string;
  /** 일을 맡은 에이전트의 역할 (agents.preset). 역할 에이전트가 아니면 null */
  role: string | null;
  source: SkillUseSource | null;
  revision: number | null;
  hash: string | null;
  tasks: number;
  done: number;
  failed: number;
  first_pass: number;
}

/** 점수 한 줄의 수와 판정: score는 한 번에 통과한 몫(%), 끝난 일이 적으면 null (판단 보류) */
export interface SkillScoreLine {
  tasks: number;
  done: number;
  failed: number;
  first_pass: number;
  score: number | null;
}

const lineOf = (s: SkillScoreLine) => ({
  tasks: s.tasks,
  done: s.done,
  failed: s.failed,
  firstPass: s.first_pass,
  score: s.score,
});

/** 버전 하나의 점수 (스킬 메뉴: 역할마다, 에이전트 화면: 스킬마다) */
export class SkillVersionScoreView {
  constructor(
    private readonly row: Readonly<SkillRoleScoreRow>,
    private readonly line: SkillScoreLine,
    /** 역할의 화면 이름 (역할 에이전트가 아니면 null) */
    private readonly roleName: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      role: r.role,
      roleName: this.roleName,
      source: r.source,
      revision: r.revision,
      hash: r.hash,
      ...lineOf(this.line),
    };
  }
}

/** 역할을 키우는 스킬 하나: 합친 점수와 버전마다의 점수 (성장 기록) */
export class SkillGrowthView {
  constructor(
    private readonly skill: Readonly<SkillCandidate>,
    private readonly total: SkillScoreLine,
    private readonly versions: readonly SkillVersionScoreView[],
  ) {}

  toJSON() {
    const s = this.skill;
    return {
      name: s.name,
      description: s.description,
      roles: [...s.roles],
      retired: s.retired,
      ...lineOf(this.total),
      versions: this.versions.map((v) => v.toJSON()),
    };
  }
}

/** 에이전트 화면의 역할 하나 (GET api/skill-roles/:role) */
export class SkillRoleView {
  constructor(
    private readonly role: string,
    private readonly roleName: string | null,
    private readonly skills: readonly SkillGrowthView[],
    private readonly rule: { days: number; minFinished: number },
  ) {}

  toJSON() {
    return {
      role: this.role,
      roleName: this.roleName,
      skills: this.skills.map((s) => s.toJSON()),
      scoreDays: this.rule.days,
      scoreMinFinished: this.rule.minFinished,
    };
  }
}
