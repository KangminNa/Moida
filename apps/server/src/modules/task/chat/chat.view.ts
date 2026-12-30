import type {
  AgentRow,
  ApprovalRow,
  ChatRow,
  ChatUpdateRow,
  OutputRow,
  ScheduleRow,
  TaskRow,
} from '../task.tables';

// 대화 묶음의 응답 모양. 웹이 `import type`으로 가져온다. view끼리는 서로 가져오지 못해서(경계 검사) 대화 · 소식을 한 파일에 둔다.
// MCP agent_updates · post_update의 모양은 chat-update.view.ts (O-1에서 나눔: 화면이 쓰지 않는다).
// REST(관리자만)는 camelCase, MCP 도구(agent_updates · post_update, docs/API설계.md 4장)는 snake_case.
// 회차 하나 = 관리자의 메시지(작업의 지시)와 상대의 답(작업의 결과). 결과물 · 기다리는 결재는 그 회차의 작업과 하위 작업의 것.

/** 대화 상대 (말을 걸 수 있는지 화면이 알린다. 막는 것은 서버의 Chat) */
export type ChatPartnerRow = Pick<AgentRow, 'name' | 'status' | 'deleted_at'>;
/** 회차 작업 한 줄 + 마지막 진행 기록과 끝나지 않은 하위 작업 수 */
/** checking: 이 회차의 검토 루프(검토 · Moda 확인)가 아직 도는가 (2026-12-08) */
export type ChatTurnTaskRow = TaskRow & Waits & { last_event: string | null; checking?: boolean };
/** no_runner: 대기열의 회차를 맡을 러너가 2분 안에 닿지 않았으면 어느 쪽인지 (서버 러너 · 그 컴퓨터의 앱). 아니면 null */
type Waits = { open_subtasks: number; no_runner?: 'server' | 'computer' | null };
/** 회차(맨 위 작업 root)와 그 아래에서 만든 결과물 */
export type ChatOutputRow = Pick<OutputRow, 'id' | 'name' | 'kind' | 'shot'> & { root: string };
/** 결과 카드에 실린 결과물 (2차 2단계). task_id: 만든 작업 (그 작업의 하네스 검사를 옆에 보인다) */
export type ChatCardOutputRow = Pick<OutputRow, 'id' | 'name' | 'kind' | 'mime' | 'task_id'>;
/** 카드 항목을 낸 작업의 결과 (하네스 검사 result.checks, 검증 고리 V) */
export type ChatCardTaskRow = Pick<TaskRow, 'id' | 'result'>;
/**
 * 검토 · Moda 판단의 판정 (검토 루프). 만드는 곳은 ChatReview.parse: 읽지 못한 답은 unknown과 글 그대로.
 * 완료 조건마다 1~5점(2026-11-20 점수로 판정): score는 평균 (점수가 없으면 null), 가장 낮은 점수는 ChatReview.lowOf
 */
export type ChatReviewVerdict = {
  verdict: 'pass' | 'fix' | 'reject' | 'unknown';
  summary: string;
  checklist: { item: string; ok: boolean; note: string; score: number | null }[];
  fixes: string[];
  skip: string[];
  score: number | null;
  /** Moda 판단(result-accept)의 다음: 방법 바꾸기 · 그만 (Moda 2 S4a 검토 루프). 없으면 고쳐서 다시 */
  next?: 'replan' | 'stop' | null;
};
/**
 * 검토 루프의 한 단계 (ReviewLoop, Moda 2 S4a): stage qa(기계 검사) · review(검토 점수) · accept(Moda 판단),
 * notes는 떨어졌으면 남은 문제, 통과면 한 줄. score는 검토 · Moda 판단의 평균 점수 (없으면 null)
 */
export type ReviewStage = { stage: string; ok: boolean; notes: string[]; score: number | null };
/**
 * 검토 루프의 기록: rounds는 검토 회차마다 본 단계들 (앞 회차들은 떨어져 고친 회차). passed면 세 단계를 모두 통과했다.
 * stopped는 통과하지 못하고 멈춘 까닭: rounds(정한 회차를 다 돎) · stalled(방법을 바꿔도 나아지지 않음) · stopped(Moda가 그만함) · waiting(승인을 기다려 고치지 못함) · unfinished(일이나 검토가 끝나지 못함, 요청 예산을 넘어 멈춤 포함).
 * best: 여러 회차를 돌았으면 가장 나은 회차(0부터), 카드는 그 회차의 결과물을 싣는다 (2026-12-08)
 */
type TrailEnd = { passed: boolean; stopped: string | null; best?: number | null };
export type ReviewTrail = TrailEnd & { rounds: ReviewStage[][] };
/** 회차(맨 위 작업 root)와 그 아래에서 기다리는 결재. held면 결과 카드를 기다린다 */
export type ChatApprovalRow = Pick<ApprovalRow, 'id' | 'action'> & { root: string; held: boolean };
/** 소식 한 줄과 남긴 에이전트의 이름 */
export type ChatUpdateLine = ChatUpdateRow & { agent: string | null };
type BoardState = ChatRow & { state: string; active: number; last_at: Date; rivals: boolean };
type KidCopy = Record<'copy' | 'branch' | 'merge', string | null>;
/**
 * 상태판의 대화 한 줄: 상대 이름(맡기 전이면 null), 상태(SQL이 정한다: 맡기 전 routing · asking, 맡은 뒤 마지막 회차로
 * working · waiting_approval · done · failed), 지금 도는 작업 수 (마지막 회차와 그 덧붙인 말의 답 아래 전부).
 * last_at은 마지막 회차의 답 · 보낸 말(last_text, 400자, C2)의 때. ask는 끝난 마지막 회차가 관리자에게 물은 것 (O1). 묻지 않았으면 null
 */
export type ChatBoardRow = BoardState &
  Record<'partner' | 'last_text' | 'ask', string | null> & {
    /** 대상 컴퓨터의 Moida 앱 러너 (M2): on · off, 앱 러너가 없으면(서버가 함) null */
    computer_moda: 'on' | 'off' | null;
    /** 마지막 회차가 나눈 일 (O1, 바로 아래 작업 6개까지). 없으면 null. 자기 사본이면 그 자리와 합친 결과 (O4a) */
    kids: (Pick<TaskRow, 'id' | 'title' | 'status'> & KidCopy)[] | null;
  };
/** 이 대화에서 시작해 아직 끝나지 않은 작업 하나 (팀이 동시에 일하는 칸, 2026-11-15) */
export type ChatTeamRow = Pick<ChatTurnTaskRow, 'id' | 'agent_id' | 'title' | 'status' | 'kind'> &
  Pick<ChatTurnTaskRow, 'parent_id' | 'wait_reason' | 'wait_until' | 'created_at' | 'version'> &
  Pick<ChatTurnTaskRow & ChatUpdateLine, 'last_event' | 'agent'> & {
    /**
     * 지금 단계 (2026-11-26 에이전트 진행 단계): lease 빌리기를 기다림 · prepare 빌려 준비 중(이번 실행의 기록 없음) · run 실행(기록이 쌓임,
     * 하위 작업 · 대표의 답을 기다리는 것 포함) · check AI가 결과를 냄(러너가 검사) · upload 이번 실행의 결과물을 올림 · approve 승인을 기다림
     */
    stage: 'lease' | 'prepare' | 'run' | 'check' | 'upload' | 'approve';
  };

/**
 * 대화의 토큰 한 묶음 (O-1): 회차(배정은 null) · 일한 에이전트(에이전트 없는 일은 null)마다의 합.
 * 수는 러너가 보고한 실행 기록의 tokens (입력 + 캐시 쓰기 + 출력, 설정 › AI 한도와 같은 수)
 */
type TokenShare = { agentId: string | null; name: string | null; tokens: number };
type TokenSum = { tokens: number; agents: TokenShare[] };
/** 대화의 토큰 합계 · 에이전트별 몫 · 회차마다 (chat-tokens.policy.ts가 만든다) */
type ChatUsage = TokenSum & { turns: (TokenSum & { turn: number })[] };

/** 대화 하나 (만들기 · 보내기의 응답, 목록 · 상세의 머리) */
export class ChatView {
  constructor(private readonly row: Readonly<ChatRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      /** 연 팀원 (O5a). null이면 관리자 */
      ownerId: r.owner_id ?? null,
      /** 맡은 에이전트. 맡기 전(배정 · 질문 중)이면 null */
      agentId: r.agent_id,
      title: r.title,
      /** 맡기 전에 받은 첫 메시지 (맡으면 첫 회차의 메시지가 되고 null) */
      pending: r.pending ?? null,
      turns: r.turns,
      /** 기기(MCP ask_agent)가 연 대화면 그 기기 (기기 목록의 id). 관리자가 연 대화면 null */
      deviceId: r.device_id ?? null,
      /** 사람의 Claude Code · Codex가 앱을 거쳐 연 대화면 그 도구 (A2). 아니면 null */
      askedFrom: r.asked_from ?? null,
      /** 목표 한 줄과 프로젝트(host/owner/repo). 새 대화를 열 때 정한다 */
      goal: r.goal ?? null,
      project: r.project ?? null,
      /** 받을 것 (html · browser · code). null이면 대화 답 */
      deliver: r.deliver ?? null,
      /** 대화의 프로젝트 (task.projects, docs/운영.md 13.2). 없으면 null */
      projectId: r.project_id ?? null,
      /** 대화의 모델 · 생각 강도 (2026-11-15 B). null이면 상대 에이전트의 설정 */
      ...{ model: r.model ?? null, effort: r.effort ?? null },
      /** 일할 컴퓨터 (T3 2026-12-18): 허브 id. null이면 이 서버 */
      targetHubId: r.target_hub_id ?? null,
      /** 작업 폴더 (L1 2026-12-20): 그 컴퓨터의 절대 경로. null이면 없음 */
      workDir: r.work_dir ?? null,
      /** 사람이 직접 연 세션에서 이어 온 대화 (O5c · 허브.md 5p-7) */
      fromSession: r.taken_session_id != null,
      /** 사본에서 일하는 대화 (O2): 준비되면 ready. null이면 원본에서 */
      copy: r.workspace_id
        ? { id: r.workspace_id, branch: r.work_branch, ready: !!r.work_path }
        : null,
      /** 멈춤 기준 (L3): all 판단마다 · confirm 확인 필요 판단만 · end 끝에서만 */
      stopMode: r.stop_mode,
      /** 고정한 때 (Moida 2 S6). null이면 고정하지 않은 대화 */
      pinnedAt: r.pinned_at?.toISOString() ?? null,
      /** 맡기 전 첫 메시지의 참조 (맡으면 첫 회차로 옮겨져 빈다) */
      pendingRefs: refsOf(r.pending_refs),
      version: r.version,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    };
  }
}

/** 대화 목록 (최근에 보낸 것부터): 맡은 에이전트의 이름과 상태 (routing · asking · working · waiting_approval · done · failed) */
export class ChatListView {
  constructor(
    private readonly rows: readonly ChatBoardRow[],
    /** 대화마다 쓴 토큰 (O-1). 없으면 0 */
    private readonly tokens: ReadonlyMap<string, number> = new Map(),
  ) {}

  toJSON() {
    return {
      chats: this.rows.map((r) => ({
        ...new ChatView(r).toJSON(),
        agentName: r.partner,
        state: r.state,
        active: Number(r.active),
        tokens: this.tokens.get(r.id) ?? 0,
        /** 세션 줄의 마지막 한 줄 (C2 2026-12-18): 첫 줄 120자, 그때 */
        last: r.last_text ? { text: r.last_text, at: r.last_at.toISOString() } : null,
        /**
         * 대상 컴퓨터에서 도는 Moda (M2 2026-12-20): on 켜져 있음 · off 꺼짐(일이 기다린다, 서버로 옮기기),
         * null이면 이 서버의 Moda가 한다 (대상이 없거나 그 컴퓨터의 앱에 Moda가 없음)
         */
        computerModa: r.computer_moda ?? null,
        /** 답을 기다리는 물음 (O1 2026-12-22): 마지막 회차가 묻고 끝났으면 그 한 줄. 없으면 null */
        ask: r.ask,
        /** 마지막 회차가 나눈 일 (O1): 세션 줄 아래에 들여 보인다 */
        kids: r.kids ?? [],
      })),
    };
  }
}

/** 회차 하나: 메시지(작업의 지시)와 답(작업의 결과), 그 아래의 결과물 · 기다리는 결재 */
export class ChatTurnView {
  constructor(
    private readonly t: Readonly<ChatTurnTaskRow>,
    private readonly outputs: readonly ChatOutputRow[],
    private readonly approvals: readonly ChatApprovalRow[],
  ) {}

  toJSON() {
    const result = (this.t.result ?? {}) as { text?: unknown; error?: unknown };
    const chat = (this.t.payload as { chat?: Record<string, unknown> } | null)?.chat;
    return {
      turn: Number(chat?.turn ?? 0),
      taskId: this.t.id,
      taskVersion: this.t.version,
      /** 기기(MCP ask_agent)가 보낸 메시지인가 */
      fromDevice: chat?.via === 'device',
      message: this.t.instruction,
      status: this.t.status,
      waitReason: this.t.wait_reason,
      createdAt: this.t.created_at.toISOString(),
      finishedAt: this.t.finished_at?.toISOString() ?? null,
      reply: typeof result.text === 'string' ? result.text : null,
      error: typeof result.error === 'string' ? result.error : null,
      progress: this.t.last_event,
      /** 검토 루프가 이 회차를 보는 중: 웹은 답을 마지막 결과로 보이지 않는다 (2026-12-08, 사람에게는 마지막 회차만) */
      checking: this.t.checking === true,
      openSubtasks: this.t.open_subtasks,
      /** 아직 시작하지 못한 까닭: 서버 러너(server)나 컴퓨터의 Moida 앱(computer)이 연결되지 않음. 아니면 null */
      noRunner: this.t.no_runner ?? null,
      /** 이 회차에 넣은 참조 (2026-11-15 B) */
      refs: refsOf((this.t.payload as { refs?: unknown } | null)?.refs),
      /** 후보 여럿에게 맡긴 회차인가 (O4b): 견주기는 GET api/chats/:id/rivals/:turn */
      rivals: 'rivals' in ((this.t.payload ?? {}) as object),
      /** 서버가 다시 맡긴 회차 (메시지는 관리자의 글이 아니라 지시문 틀 result-check · result-fix) */
      fix: chat?.fix === true,
      /** 다시 맡긴 까닭: qa · review · accept(검토 루프의 기계 검사 · 검토 점수 · Moda 판단) · setting(승인 뒤 이어서) */
      fixBy: textOf(chat?.fixBy),
      /** 서버가 PR을 고치라고 연 회차: ci(O6a) · review(O6b), 상대의 새 말에 연 회차: reply(V5b), 켜 둔 사이트의 새것: arrive. 메시지는 지시문 틀. O6b 전의 회차는 ci 칸만 있다 */
      pull: chat?.ci === true ? 'ci' : textOf(chat?.pull),
      /** 서버가 연 회차의 화면용 한 줄 (O-3). 관리자의 말이거나 O-3 전 회차면 null */
      note: textOf(chat?.note),
      /** 이번 회차의 받을 것 (대표가 set_deliver로 정함 · 레시피, O-3)과 까닭. 정하지 않았으면 null (대화의 받을 것을 본다) */
      deliver: textOf(chat?.deliver),
      deliverNote: textOf(chat?.deliverNote),
      /** 대표가 맡기 전에 물은 목표 확인 질문 (2026-11-20, MCP ask_brief). 묻지 않았으면 null. 답은 다음 회차의 메시지다 */
      brief: turnPartOf<{ stake?: string; questions: BriefQuestion[] }>(chat?.brief, 'questions'),
      /** 대표가 낸 디자인 시안 (P4, MCP offer_drafts). 내지 않았으면 null. 고른 시안이 다음 회차의 메시지다 */
      drafts: turnPartOf<{ drafts: TurnDraft[] }>(chat?.drafts, 'drafts'),
      /** 대표가 물은 프로젝트로 열기 (2026-12-09, MCP project_offer). 묻지 않았으면 null. 여는 것은 관리자 */
      projectOffer: turnPartOf<ProjectOffer>(chat?.projectOffer, 'lanes'),
      outputs: this.outputs
        .filter((o) => o.root === this.t.id)
        .map((o) => ({ id: o.id, name: o.name, kind: o.kind, shot: o.shot })),
      approvalIds: this.mine(false).map((a) => a.id),
      /** 결과 카드를 기다리는 결재 (2026-12-13): 검토 루프가 끝나면 카드에 실린다. 그 전에는 대화에 몇 개 · 무엇인지만 보인다 */
      heldApprovals: this.mine(true).map((a) => ({ id: a.id, action: a.action })),
    };
  }

  private mine(held: boolean) {
    return this.approvals.filter((a) => a.root === this.t.id && a.held === held);
  }
}

/** 결재에 실린 바뀔 칸 (설정 바꾸기, 2026-11-15 C). approval.view.ts와 같은 모양 (view끼리 가져오지 못한다) */
const changesOf = (payload: unknown) => listIn<Line>(payload, 'changes');
type Line = { field: string; label?: string; before: unknown; after: unknown; grant: boolean };

/**
 * 회차에 서버가 적은 묶음 (목표 확인 질문 turn-brief.policy.ts · 디자인 시안 turn-drafts.policy.ts와 같은 모양,
 * view는 표 인터페이스만 가져온다): 요약과 list 칸의 목록이 있으면 그대로, 없으면 null
 */
function turnPartOf<T>(raw: unknown, list: string): (T & { summary: string }) | null {
  const v = raw as (T & { summary: string } & Record<string, unknown>) | null | undefined;
  return typeof v?.summary === 'string' && Array.isArray(v[list]) ? v : null;
}
type BriefQuestion = { text: string; why: string; choices: string[]; suggested: string };
/** 시안 하나: 결과물 · 찍은 그림 (옛 Penpot 시안은 결과물이 null) */
type TurnDraft = Record<'name' | 'title' | 'note', string> &
  Record<'outputId' | 'desktop' | 'phone', string | null>;
/** 프로젝트로 열기 제안의 작업 줄 (turn-project-offer.policy.ts와 같은 모양) */
type ProjectOffer = { lanes: { kind: string; note: string }[] };

/** 목록이면 그대로, 아니면 null (안의 모양은 넣은 쪽이 봤다) */
const listOf = <T>(v: unknown) => (Array.isArray(v) ? (v as T[]) : null);
const listIn = <T>(v: unknown, k: string) => listOf<T>((v as Record<string, unknown>)?.[k]);
/** 글자면 그대로, 아니면 null */
const textOf = (v: unknown) => (typeof v === 'string' ? v : null);

/** 참조의 칸 (payload.refs · chats.pending_refs). 서버가 적은 값이지만 내보낼 칸은 여기서 고른다 */
const refsOf = (raw: unknown) =>
  (listOf<Record<string, unknown>>(raw) ?? []).map((r) => ({
    kind: String(r.kind ?? ''),
    id: textOf(r.id),
    title: String(r.title ?? ''),
    private: r.private === true,
    url: textOf(r.url),
    browser: r.browser === true,
    /** 사진인 결과물 (화면이 작은 사진으로 그린다) */
    image: r.image === true,
    /** 지난 세션(C4a)의 회차. 없으면 세션 전체 */
    ...(typeof r.n === 'number' ? { n: r.n } : {}),
  }));

/** 작업 결과의 하네스 검사 (러너가 submit_result의 result.checks로 보냈고 서버가 모양을 봤다). 없으면 null */
const checksOf = (result: unknown) => listIn<Check>(result, 'checks')?.map(checkOf) ?? null;
const checkOf = ({ name, ok, how, retried }: Check) => ({ name, ok, how, retried });
type Check = { name: string; ok: boolean; how: string; retried: boolean };

/** 카드에 실린 승인의 무엇을 · 승인하면 · 반려하면 · 왜 (ApprovalBrief, 2026-12-14). 승인 id → 줄 */
type CardLine = { what: string; onApprove: string; onReject: string; why: string | null };
export type ChatCardLines = ReadonlyMap<string, CardLine>;

/**
 * 기다리는 결과 카드 (2차 2단계): 실린 결재(동작)와 결과물, 받을 것의 검사, 검토자 짝의 의견.
 * 항목은 한 모양이다 (kind: action · output). 결정은 POST /api/approvals/:id/decide { version, decision, note?, picked? }
 */
export class ChatCardView {
  constructor(
    private readonly card: Readonly<ApprovalRow>,
    private readonly actions: readonly ApprovalRow[],
    private readonly outputs: readonly ChatCardOutputRow[],
    /** 항목을 낸 작업들의 결과 (하네스 검사) */
    private readonly tasks: readonly ChatCardTaskRow[],
    private readonly deliver: string | null,
    /** 받을 것의 검사와 검토 루프 (gate: 루프를 돌지 않은 회차면 null, ReviewLoop) */
    private readonly check: { passed: boolean; continues: boolean; gate: ReviewTrail | null },
    private readonly review: ChatReviewVerdict | null,
    private readonly lines: ChatCardLines,
  ) {}

  private checksFor(taskId: string | null) {
    return checksOf(this.tasks.find((t) => t.id === taskId)?.result ?? null);
  }

  toJSON() {
    return {
      id: this.card.id,
      version: this.card.version,
      turn: this.card.target_version,
      createdAt: this.card.created_at.toISOString(),
      items: [
        ...this.actions.map((a) => ({
          kind: 'action',
          id: a.id,
          label: a.action,
          action: a.action as string | null,
          targetKind: a.target_kind as string | null,
          targetId: a.target_id as string | null,
          /** 대상의 판 (앱 코드 공개면 버전 번호: 미리 보기 주소) */
          targetVersion: a.target_version as number | null,
          note: a.note,
          mime: null as string | null,
          changes: changesOf(a.payload),
          /** 바꾸는 설정 (agent · goal · notice …, 2026-11-15 D). 설정 바꾸기가 아니면 null */
          setting: textOf((a.payload as { setting?: unknown } | null)?.setting),
          /** 이 항목을 낸 작업의 하네스 검사 (없으면 null) */
          checks: this.checksFor(a.task_id),
          /** 승인 카드의 줄 (2026-12-14): 무엇을 · 승인하면 · 반려하면 · 왜 */
          brief: this.lines.get(a.id) ?? null,
        })),
        ...this.outputs.map((o) => ({
          kind: 'output',
          id: o.id,
          label: o.name,
          action: null as string | null,
          targetKind: null as string | null,
          targetId: null as string | null,
          targetVersion: null as number | null,
          note: null as string | null,
          mime: o.mime as string | null,
          changes: null as ReturnType<typeof changesOf>,
          setting: null as string | null,
          checks: this.checksFor(o.task_id),
          brief: null as ReturnType<ChatCardLines['get']> | null,
        })),
      ],
      /**
       * 받을 것과 검사 (받을 것을 정하지 않았으면 deliver null, passed true). continues: 아직 없지만 카드의 설정 바꾸기를
       * 승인하면 대표가 이어서 낸다 (O-2 continue, 스토어 2-6)
       */
      deliver: this.deliver,
      ...this.check,
      /** 검토자 짝의 판정 (검토하지 않았으면 null, 검증 고리 V) */
      review: this.review,
    };
  }
}

/** 이 대화에 회차를 쌓는 자동화 (O-3, 대화 레시피의 chat_id). 매일이면 시각 "HH:MM" (at_time) */
export type ChatAutomationRow = Pick<ScheduleRow, 'id' | 'title' | 'enabled' | 'trigger'> &
  Pick<ScheduleRow, 'mode' | 'weekdays' | 'every_hours' | 'every_minutes' | 'next_run_at'> &
  Record<'at_time', string | null>;

/**
 * 대화 하나와 회차들 (오래된 것부터, 최근 ChatQuery.TURNS개), 상태 · 최근 소식(과정), 결과 카드 (2차 2단계),
 * 이 대화의 자동화 (O-3)
 */
export class ChatDetailView {
  constructor(
    private readonly chat: Readonly<ChatRow>,
    private readonly partner: Readonly<ChatPartnerRow> | null,
    private readonly turns: readonly ChatTurnView[],
    private readonly board: Readonly<ChatBoardRow> | null,
    private readonly news: readonly ChatUpdateLine[],
    private readonly automations: readonly ChatAutomationRow[],
    private readonly card: ChatCardView | null,
    /** 이 대화에서 시작해 아직 끝나지 않은 작업 (오래된 것부터) */
    private readonly team: readonly ChatTeamRow[] = [],
    /** 이 대화의 일이 쓴 토큰 (O-1, query가 ChatTokens.usage로 묶는다) */
    private readonly usage: ChatUsage = { tokens: 0, agents: [], turns: [] },
    /** 일하는 중인 요청이 쓴 예산의 몫 (0~, 가장 많이 쓴 칸, 2026-12-08). 일하지 않으면 null */
    private readonly budget: number | null = null,
    /** 관리자가 멈춘 때 (2026-12-09). 멈추지 않았으면 null */
    private readonly pausedAt: Date | null = null,
  ) {}

  toJSON() {
    const p = this.partner;
    return {
      chat: new ChatView(this.chat).toJSON(),
      /** 맡은 에이전트 (맡기 전이면 null) */
      partner: p && { name: p.name, paused: p.status === 'paused', deleted: p.deleted_at !== null },
      turns: this.turns.map((t) => t.toJSON()),
      /** routing · asking · working · waiting_approval · done · failed, 지금 도는 작업 수 */
      state: this.board?.state ?? 'done',
      active: Number(this.board?.active ?? 0),
      /** 대상 컴퓨터의 Moda (M2): on · off(일이 기다린다, 서버로 옮기기) · null(서버가 한다) */
      computerModa: this.board?.computer_moda ?? null,
      /** 최근 소식 (오래된 것부터): 과정 · 덧붙인 말 · O-2 전 대화의 질문 · 맡음 (기록) */
      news: this.news.map((r) => ({
        n: Number(r.n),
        kind: r.kind,
        text: r.text,
        agent: r.agent,
        taskId: r.task_id,
        createdAt: r.created_at.toISOString(),
        /**
         * 종류마다의 모양: 판단(decision, L1) { chosen, alternatives, why, weight, step },
         * 일하는 중에 보낸 말(appended) · 읽음(heard) { hear, says } (chat-update.view.ts의 say). 없으면 null
         */
        data: r.data,
      })),
      /** 이 대화에 회차를 쌓는 자동화 (O-3): 매일 시각(atTime "HH:MM") · 요일(월 1 ~ 일 7) 또는 N시간 · N분마다 */
      automations: this.automations.map((a) => ({
        id: a.id,
        title: a.title,
        enabled: a.enabled,
        trigger: a.trigger,
        mode: a.mode,
        atTime: a.at_time,
        weekdays: a.weekdays,
        everyHours: a.every_hours,
        everyMinutes: a.every_minutes,
        nextRunAt: a.next_run_at?.toISOString() ?? null,
      })),
      /** 기다리는 결과 카드 (없으면 null) */
      card: this.card?.toJSON() ?? null,
      /** 관리자가 멈춘 때 (멈추지 않았으면 null). 멈춘 동안 그 대화의 일은 돌지 않는다 (2026-12-09) */
      pausedAt: this.pausedAt?.toISOString() ?? null,
      /** 쓴 토큰 (O-1): 대화 전체 · 에이전트별, 회차마다 (배정은 대화 합계에만) */
      usage: { budget: this.budget, ...this.usage },
      /** 팀이 동시에 일하는 칸 (2026-11-15): 회차 · 덧붙인 말의 답 · 검토와 그 아래에서 끝나지 않은 작업. parentId로 맡긴 사슬 */
      team: this.team.map((t) => ({
        taskId: t.id,
        agentId: t.agent_id,
        agent: t.agent,
        title: t.title,
        /** 일의 종류 (2026-12-01: 대화 옆 칸이 브라우저 일을 맡기자마자 연다) */
        kind: t.kind,
        status: t.status,
        /** 멈추기(작업 취소)에 함께 보낸다 (2026-12-05 대화 옆 칸의 [멈추기]) */
        version: t.version,
        waitReason: t.wait_reason,
        /** 하위 작업을 기다리는 기한 (지나면 다 끝나지 않아도 깬다, 팀원 기다리기) */
        waitUntil: t.wait_until?.toISOString() ?? null,
        parentId: t.parent_id,
        createdAt: t.created_at.toISOString(),
        lastEvent: t.last_event,
        stage: t.stage,
      })),
    };
  }
}
