import type { AgentRow, OutputRow, ProfileNoteRow, ProjectRow, TaskRow } from '../task.tables';

// 러너 · 에이전트가 MCP로 받는 작업의 모양 (next_jobs · report_progress · submit_result · split). 도구의 모양이라 snake_case.
// 화면이 받는 모양은 task.view.ts. view끼리는 서로 가져오지 않는다 (경계 검사: view는 표 인터페이스만)

/** 하위 작업이 만든 결과물 한 줄 (깨어난 위 작업에게 보인다) */
export type SubtaskOutputRow = Pick<OutputRow, 'id' | 'task_id' | 'name' | 'kind'>;

/** 일에 실린 모델 · 생각 강도 · 엔진 (payload.runtime): 대화의 회차, 모델 · 엔진을 정해 맡긴 하위 작업 */
/** 에이전트의 도구와 다른 엔진으로 도는가 */
function swapped(r: Readonly<TaskRow>, tool: string): boolean {
  const chosen = runtimeOf(r)?.tool;
  return chosen !== undefined && chosen !== '' && chosen !== tool;
}

/** 대화의 소식 (JobChatView): payloadOf는 일하는 중에 붙인 사진을 참조에 더한다 */
type ChatPart = { toJSON(): unknown; payloadOf(payload: Payload): Payload };
type Payload = Readonly<Record<string, unknown>>;

type Runtime = {
  model?: string;
  effort?: string;
  tool?: string;
  /** 빌려 간 컴퓨터가 대신 쓰는 AI와 그 AI에 맞춘 모델 · 강도 (TaskEngine.seat) */
  here?: { tool: string; model: string; effort: string } | null;
};

function runtimeOf(r: Readonly<TaskRow>): Runtime | null {
  return (r.payload as { runtime?: Runtime } | null)?.runtime ?? null;
}

function engineOf(r: Readonly<TaskRow>, tool: string): string {
  const runtime = runtimeOf(r);
  return runtime?.here?.tool || runtime?.tool || tool;
}

/** 위 작업이 정한 결과 형식 (payload.deliver, split의 deliver, D1). 맡긴 일이 아니거나 없으면 null */
function deliverOf(r: Readonly<TaskRow>): string | null {
  const deliver = (r.payload as { deliver?: unknown } | null)?.deliver;
  return typeof deliver === 'string' && deliver !== '' ? deliver : null;
}

/** 하위 작업을 기다리다 깬 까닭 (payload.wake: all · failed · deadline · owner, 팀원 기다리기 SubtaskWait). 없으면 null */
function wakeOf(r: Readonly<TaskRow>): string | null {
  const wake = (r.payload as { wake?: unknown } | null)?.wake;
  return typeof wake === 'string' ? wake : null;
}

/** 작업의 대상. 없으면 null (task.view.ts와 같은 모양) */
function targetOf(r: Readonly<TaskRow>) {
  return r.target_kind === null
    ? null
    : { kind: r.target_kind, id: r.target_id, version: r.base_version };
}

/** 팀원 한 명의 일 수 (AgentRepository.roster가 읽는 줄): 쥔 일, 최근 7일의 끝냄 · 실패 · 고쳐 달라 · 반려, 허락받았고 켜진 커넥터 */
export interface TeamStatRow {
  agent_id: string;
  open: number;
  done: number;
  failed: number;
  revised: number;
  connectors: readonly string[];
  /**
   * 최근 30일 성적표 (2026-11-20, AgentRepository.scores의 한 줄): judged · first_pass · avg_fixes · decided · sent_back ·
   * finished · passed · pass_rate(주 지표, TaskScore) · tokens_per_done. 러너가 이름으로 읽는다. 없으면 null
   */
  scorecard: Readonly<Record<string, number | null>> | null;
  /** 엔진마다 (2026-11-28): engine · live(지금 고를 수 있음) · 최근 30일 done · failed · revised · passed(한 번에 통과) · tokens_per_done · minutes_per_done */
  engines: readonly Readonly<Record<string, string | number | boolean | null>>[];
}

/** next_jobs의 에이전트 한 명: 대표가 일을 맡길 수 있는 에이전트 (팀원 정보 D1, TeamRoster. 팀은 2026-11-21에 없앴다) */
export class JobTeamMemberView {
  private stat: Readonly<TeamStatRow> | null = null;

  constructor(
    private readonly row: Readonly<AgentRow>,
    /** 이 팀원에게 맡길 수 있는 일의 종류 */
    private readonly kinds: readonly string[],
  ) {}

  /** 일 수 · 커넥터 · 성적표 (팀원 정보, 2026-11-17) */
  withStats(stat: Readonly<TeamStatRow> | null): this {
    this.stat = stat;
    return this;
  }

  toJSON() {
    const r = this.row;
    const s = this.stat;
    return {
      agent_id: r.id,
      name: r.name,
      role: r.role,
      status: r.status,
      kinds: this.kinds,
      tool: r.tool,
      open: s?.open ?? 0,
      recent: { done: s?.done ?? 0, failed: s?.failed ?? 0, revised: s?.revised ?? 0 },
      scorecard: s?.scorecard ?? null,
      engines: s?.engines ?? [],
      connectors: s?.connectors ?? [],
    };
  }
}

/** 나눈 일의 사본이 어느 브랜치에서 어디까지 합쳐졌는가 (payload.part, PartCopy가 적는다). 검증 일은 고치지 않아 null */
function mergeOf(r: Readonly<TaskRow>) {
  const { part, copy, verifyOf } = (r.payload ?? {}) as {
    part?: { merge: string | null; files: string[]; error: string | null };
    copy?: { branch: string };
    verifyOf?: unknown;
  };
  if (!part || typeof verifyOf === 'string') return null;
  const { merge, files, error } = part;
  return { state: merge ?? 'waiting', branch: copy?.branch ?? null, files, error };
}

/** next_jobs의 하위 작업 결과 하나. 깨어난 위 작업이 결과를 모을 때 */
export class JobSubtaskResultView {
  /** 위 작업에게 보이는 결과 글의 길이 */
  private static readonly SUMMARY_MAX = 2000;

  constructor(
    private readonly row: Readonly<TaskRow>,
    /** 맡은 에이전트의 이름 */
    private readonly agent: string | null,
    /** 러너가 낸 결과 글 (앞부분만 내보낸다) */
    private readonly summary: string | null,
    private readonly error: string | null,
  ) {}

  get taskId(): string {
    return this.row.id;
  }

  toJSON() {
    const r = this.row;
    return {
      task_id: r.id,
      title: r.title,
      agent: this.agent,
      status: r.status,
      summary: this.summary?.slice(0, JobSubtaskResultView.SUMMARY_MAX) ?? null,
      error: this.error,
      deliver: deliverOf(r),
      // 자기 사본에서 한 일이면 세션의 사본에 합쳤는가 (O4a): { state, branch, files, error }
      merge: mergeOf(r),
      // 끝나지 않은 일(먼저 깨어났을 때): 기다리는 것(approval · subtasks)과 맡긴 때 (러너가 몇 분째인지 센다)
      waiting: r.wait_reason,
      since: r.created_at.toISOString(),
    };
  }
}

/**
 * 러너에게 실어 보내는 스킬 한 판 (next_jobs의 skill_package, 지시문 틀은 prompt_package). 러너는 디스크의 skills/ 대신 이것으로 깐다.
 * source: repo(서버 이미지의 저장소 판) · console(주인이 고친 판, revision은 그 판 번호)
 */
export class JobSkillView {
  constructor(
    readonly name: string,
    private readonly source: string,
    private readonly revision: number | null,
    private readonly hash: string,
    private readonly files: Readonly<Record<string, string>>,
  ) {}

  toJSON() {
    return {
      name: this.name,
      source: this.source,
      revision: this.revision,
      hash: this.hash,
      files: this.files,
    };
  }
}

/** 에이전트의 지시문에 실을 "쓸 수 있는 스킬" 한 줄 (SkillChoices.pick, 2026-11-28 역할마다 스킬을 키운다) */
export interface JobSkillChoice {
  name: string;
  description: string;
  /** 이 에이전트의 역할을 키우는 스킬인가 (아니면 이름만 짧게 뒤에) */
  mine: boolean;
  /** 이 역할에서 한 번에 통과한 몫(%). 끝난 일이 적으면 null (판단 보류) */
  score: number | null;
  tasks: number;
}
/**
 * 러너가 빌려 간 일 하나 (next_jobs). MCP 도구의 모양이라 snake_case. run_token은 여기서 한 번만 나간다.
 * 연결 확인(task.kind가 ai_test)에는 에이전트도 run_token도 없다. 어느 도구인지는 task.payload.tool에 있다.
 */
export class JobView {
  constructor(
    private readonly row: Readonly<TaskRow>,
    private readonly skill: string | null,
    private readonly revisionNote: string | null,
    /** lead: 공간의 대표 (Agent.lead, O-2) */
    private readonly agent: Readonly<
      Pick<AgentRow, 'id' | 'name' | 'role' | 'tool' | 'model' | 'effort'> & {
        lead: boolean;
      }
    > | null,
    private readonly runToken: string | null,
    /** 바로 아래 팀. 팀이 없으면 비어 있다 */
    private readonly team: readonly JobTeamMemberView[],
    /** 맡긴 하위 작업의 결과. 하위 작업이 끝나 깨어난 일에만 있다 */
    private readonly subtaskResults: readonly JobSubtaskResultView[],
    /** 앞으로 위임할 수 있는 횟수 */
    private readonly roundsLeft: number,
    /** 스킬의 지금 판 (파일까지). 스킬이 없는 일이면 null */
    private readonly skillPackage: JobSkillView | null = null,
  ) {}

  /** 지시문 틀(러너 스킬 moida-runner)의 지금 판. 에이전트 없는 일(연결 확인 · 웹 로그인)은 null */
  private promptPackage: JobSkillView | null = null;

  /** 모델 등급(fast · normal · best)을 그 엔진의 모델 이름으로 (Engine.modelFor, 2026-12-18). 없으면 그대로 */
  private modelFor: (tool: string, model: string) => string = (_tool, model) => model;

  withModels(modelFor: (tool: string, model: string) => string): this {
    this.modelFor = modelFor;
    return this;
  }

  withPrompt(prompt: JobSkillView | null): this {
    this.promptPackage = prompt;
    return this;
  }

  /** 대화의 일이면 덧붙인 말 · 팀 소식 (러너가 지시문의 단락으로 그린다). 그 밖의 일은 null */
  private chat: ChatPart | null = null;

  withChat(chat: ChatPart | null): this {
    this.chat = chat;
    return this;
  }

  /** 하위 작업마다 만든 결과물 (작업 id → 결과물). 깨어난 위 작업이 결재문의 근거(output_id)로 건다 */
  private made: ReadonlyMap<string, readonly SubtaskOutputRow[]> = new Map();

  withOutputs(made: ReadonlyMap<string, readonly SubtaskOutputRow[]>): this {
    this.made = made;
    return this;
  }

  /** 끝나지 않은 하위 작업마다 최근 진행 기록 (작업 id → 줄, 2026-11-20). 도움 요청 줄도 여기 있다 */
  private progress: ReadonlyMap<string, readonly string[]> = new Map();

  withProgress(progress: ReadonlyMap<string, readonly string[]>): this {
    this.progress = progress;
    return this;
  }

  /** 이 에이전트에게 허락한 외부 도구 (2차 7단계). 러너가 MCP 설정에 더한다. headers에만 토큰이 있다 */
  private tools: readonly { toJSON(): object }[] = [];

  /** 이 일의 작업 토큰 (원격 MCP를 서버가 이어 줄 때 함께 싣는다) */
  get token(): string | null {
    return this.runToken;
  }

  withTools(tools: readonly { toJSON(): object }[]): this {
    this.tools = tools;
    return this;
  }

  /** 나에 대한 기록 (Moida 2 S4b, 러너가 틀 profile로 그린다): 끝내지 않은 줄, 에이전트의 일에만 */
  private profile: readonly Pick<ProfileNoteRow, 'block' | 'body' | 'certainty'>[] = [];

  /** 프로젝트 지도 (docs/운영.md 13.2, 러너가 틀 project로 그린다): 프로젝트 대화의 일에만, 지도가 있을 때만 */
  private project: Pick<ProjectRow, 'id' | 'name' | 'map' | 'stack' | 'commands'> | null = null;

  /** 에이전트 훅 (docs/운영.md D28 · 13.5 P5, 러너가 on_start · after_change · before_finish를 칸에서 돌린다): HookQuery.forJob의 View */
  private hooks: { toJSON(): unknown } | null = null;

  /** project: 그 일의 대화의 프로젝트 (지도가 없으면 null), hooks: Moda 전체 · 그 프로젝트의 훅 */
  withProfile(lines = this.profile, project = this.project, hooks = this.hooks): this {
    this.profile = lines;
    this.project = project;
    this.hooks = hooks;
    return this;
  }

  /** 지금 자리 (2026-12-07, 러너가 틀 here로 그린다): Moda 회차의 프로젝트와 이은 저장소. Moda가 repo_* · screen_read로 먼저 직접 본다 */
  private here: Pick<ProjectRow, 'id' | 'name' | 'repo_id'> | null = null;

  withHere(here: typeof this.here): this {
    this.here = here;
    return this;
  }

  /** 에이전트가 더 고를 수 있는 스킬 (2026-11-28 역할마다 스킬을 키운다, 러너가 틀 skill-choices로 그린다) */
  private skillChoices: readonly JobSkillChoice[] = [];

  withSkillChoices(choices: readonly JobSkillChoice[]): this {
    this.skillChoices = choices;
    return this;
  }

  /** 이어받은 앞 이야기를 붙인 payload (O5c). 없으면 표의 것 그대로 */
  private payload: Readonly<Record<string, unknown>> | null = null;

  get source(): Readonly<TaskRow> {
    return this.row;
  }

  withPayload(payload: Readonly<Record<string, unknown>> | null): this {
    this.payload = payload;
    return this;
  }

  /** 이번 실행의 id (task_runs). 러너가 보고 · 제출 · 돌려주기 · 올리기에 되돌려 보내면 서버가 지금 실행인지 견준다 (2026-12-24) */
  private runId: string | null = null;

  /** 이번 실행의 세션 키 · CLI 세션 (2026-11-17). 기록하지 않는 일은 null */
  private run: { toJSON(): unknown } | null = null;

  withRun(runId: string | null, run: { toJSON(): unknown } | null): this {
    this.runId = runId;
    this.run = run;
    return this;
  }

  toJSON() {
    const r = this.row;
    const a = this.agent;
    const here = runtimeOf(r)?.here;
    const payload = (this.payload ?? r.payload) as Payload;
    return {
      task: {
        id: r.id,
        kind: r.kind,
        title: r.title,
        payload: this.chat?.payloadOf(payload) ?? payload,
        lease_until: r.lease_until?.toISOString() ?? null,
      },
      instruction: r.instruction,
      deliver: deliverOf(r),
      target: targetOf(r),
      skill: this.skill,
      skill_package: this.skillPackage?.toJSON() ?? null,
      prompt_package: this.promptPackage?.toJSON() ?? null,
      chat_updates: this.chat?.toJSON() ?? null,
      revision_note: this.revisionNote,
      // 하위 작업을 기다리다 깬 까닭 (팀원 기다리기). 처음 빌려 가는 일이면 null
      wake: wakeOf(r),
      // model · effort: AI CLI에 넘길 모델 · 생각 강도. 빈 글이면 CLI의 기본 (2차 7단계).
      // 대화가 정해 둔 것(payload.runtime, 2026-11-15 B)이 있으면 그 회차에는 그것을 쓴다. 하위 작업에는 맡긴 쪽이 고르거나
      // 상한으로 낮춘 모델이 실린다 (ModelTier, 2026-11-19).
      // lead: 대표의 일 (O-2). 러너가 지시문 틀의 lead 단락을 넣는다 (나눠 맡기기 · 설정 제안 · 결과 중심)
      agent:
        a === null
          ? null
          : {
              id: a.id,
              name: a.name,
              role: a.role,
              // 엔진을 고른 일(2026-11-28)은 그 엔진으로, 에이전트의 모델 · 강도는 다른 엔진의 값이라 넘기지 않는다
              tool: engineOf(r, a.tool),
              // 등급(fast · normal · best)은 그 엔진의 모델 이름으로 (Engines.modelFor, 2026-12-18)
              model: this.modelFor(
                engineOf(r, a.tool),
                here?.model ?? (runtimeOf(r)?.model || (swapped(r, a.tool) ? '' : a.model)),
              ),
              effort:
                here?.effort ?? (runtimeOf(r)?.effort || (swapped(r, a.tool) ? '' : a.effort)),
              lead: a.lead,
            },
      run_token: this.runToken,
      team: this.team.map((m) => m.toJSON()),
      subtask_results: this.subtaskResults.map((s) => ({
        ...s.toJSON(),
        progress: [...(this.progress.get(s.taskId) ?? [])],
        outputs: (this.made.get(s.taskId) ?? []).map(({ id, name, kind }) => ({ id, name, kind })),
      })),
      rounds_left: this.roundsLeft,
      tools: this.tools.map((t) => t.toJSON()),
      profile: this.profile.map((p) => ({ block: p.block, body: p.body, certainty: p.certainty })),
      project: this.project ? { ...this.project } : null,
      hooks: this.hooks?.toJSON() ?? null,
      here: this.here && {
        project: { id: this.here.id, name: this.here.name },
        repo_id: this.here.repo_id,
      },
      skill_choices: this.skillChoices.map((c) => ({ ...c })),
      run_id: this.runId,
      run: this.run?.toJSON() ?? null,
    };
  }
}

/** next_jobs의 답. concurrency: 러너 메뉴에서 정한 동시에 하는 일의 수 (null이면 러너가 띄울 때의 값, 2026-11-20) */
export class NextJobsView {
  constructor(
    private readonly jobs: readonly JobView[],
    private readonly concurrency: number | null = null,
  ) {}

  toJSON() {
    return { jobs: this.jobs.map((j) => j.toJSON()), concurrency: this.concurrency };
  }
}
