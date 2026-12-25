import { Forbidden } from './errors';
import type { SecretBox } from './secret-box';

// 요청한 주체. Guard가 만들고, Service는 첫 줄에서 권한을 묻고, Query는 공개 범위를 거를 때 쓴다.
// 모듈 경계를 넘을 수 있도록 값으로만 이루어진다 (서버를 나누면 그대로 토큰 내용이 된다).
export abstract class Actor {
  static readonly UPLOAD = 'upload';
  static readonly READ_PUBLIC = 'read_public';
  static readonly READ_ALL = 'read_all';
  static readonly WRITE = 'write';
  /** 러너: 일을 빌리고, 진행을 알리고, 끝낸다 */
  static readonly RUN = 'run';
  /** 에이전트: 서버 브라우저로 하는 작업(browse)을 맡는다. read_all과 함께 줄 수 없다 */
  static readonly BROWSE = 'browse';
  /** 에이전트: 코드 작업(code)을 맡는다. read_all · write와 함께 줄 수 없다 (docs/코드작업.md) */
  static readonly CODE = 'code';
  /** 에이전트: 만들기 작업(make)을 맡는다. 칸 안에서 셸로 파일을 만든다. read_all · write와 함께 줄 수 없다 */
  static readonly MAKE = 'make';
  /**
   * 기기: 코드 러너 칸. 셸이 있는 일(Task.SANDBOXED)을 빌린다. 칸으로 연결할 때만 생기고 주인이 줄 수 없다.
   * 러너가 알리는 값이 아니라 이 권한으로 판단한다: 내 컴퓨터 러너가 칸이라고 말해도 셸 있는 일을 받지 못하게
   */
  static readonly SANDBOX = 'sandbox';
  /**
   * 기기: 서버 러너. 서버 브라우저 일(browse)을 빌린다. 서버 러너로 연결할 때만 생기고 주인이 줄 수 없다 (2026-12-12).
   * 러너가 알리는 "브라우저 있음"이 아니라 이 권한으로 판단한다: 내 컴퓨터 러너가 브라우저가 있다고 말해도 사이트 일을 받지 못하게
   */
  static readonly SERVER = 'server';
  /**
   * 기기: 서버 팀(관리자 바로 아래 에이전트, 비우면 기본 대표)에게 일을 맡기고 소식을 받는다 (MCP ask_agent · agent_updates).
   * 관리자가 기기 메뉴에서 켠다. 그 기기가 연 대화만 이어 쓰고 읽는다. 결재는 하지 못한다
   */
  static readonly DELEGATE = 'delegate';
  /**
   * 기기: 대화의 소식만 읽는다 (MCP agent_updates, 2차 1-3). 내 컴퓨터의 훅 · 상태 줄이 쓰는 소식 기기의 권한이고
   * 다른 권한과 함께 두지 않는다 (보내기 · 결재 · 읽기 넓히기 없음)
   */
  static readonly NEWS = 'news';
  /**
   * 기기: 기다리는 결재 · 질문만 읽는다 (MCP inbox, 2차 4단계). 브라우저 확장이 아이콘의 숫자로 보인다.
   * 확장 기기(OAuth scope=extension)가 갖고, 관리자도 기기 메뉴에서 줄 수 있다
   */
  static readonly INBOX = 'inbox';
  /**
   * 기기: 이 컴퓨터의 Claude Code · Codex 세션 파일을 원본 그대로 올린다 (MCP session_push, docs/세션.md).
   * 올리기만 한다: 모은 세션을 읽는 권한이 아니다
   */
  static readonly SESSIONS = 'sessions';
  /**
   * 기기: 공간에 모인 세션의 정리본 줄을 읽기만 한다 (MCP session_find · session_outline · session_read · session_trail, B1 docs/세션.md 7b · C1).
   * 내 AI 도구가 지난 세션을 찾아 읽는 권한. 관리자가 기기 메뉴에서 켜거나 승인 화면의 "전부" 묶음으로 준다.
   * 작업 토큰(Moda)은 늘 갖는다 (AgentActor.can)
   */
  static readonly MEMORY = 'memory';
  /**
   * 기기: 허브 앱 (H1, docs/허브.md). 웹소켓 /api/hub로 붙어 Moda의 스크립트를 받고 사건을 올린다.
   * 허브 앱이 OAuth scope=hub로만 받고 주인이 주거나 넓히지 못한다 (함께 두는 것은 sessions · delegate뿐, DB CHECK devices_hub_only)
   */
  static readonly HUB = 'hub';
  /** 작업 토큰을 가진 에이전트만의 자격 (request_approval). 기기에 줄 수 있는 권한이 아니다 */
  static readonly AGENT = 'agent';
  /**
   * 바깥으로 보내는 도구의 자격 (2026-11-16 사이트 도구 site_run): 작업 토큰을 가진 에이전트. 기기에 줄 수 있는 권한이 아니다.
   * 예전에는 비공개를 읽는 에이전트를 뺐지만, 2026-11-21부터 모든 에이전트가 같은 에이전트라 비공개도 읽고 바깥 도구도 쓴다
   * (바깥으로 바뀌는 동작은 원칙 7대로 승인 뒤: 사이트 쓰기 도구는 맡기면 결재를 기다린다).
   * 지금은 AGENT와 같다: 기능 패키지(browser-tabs · map)가 이 이름으로 동작을 열어 둔 약속이라 별칭으로 남긴다
   */
  static readonly AGENT_OUT = 'agent_out';

  abstract readonly kind: string;

  constructor(
    readonly spaceId: string | null,
    readonly id: string | null,
  ) {}

  abstract can(scope: string): boolean;

  assertCan(scope: string): void {
    if (!this.can(scope)) throw new Forbidden(scope);
  }

  /**
   * 주인만 할 수 있는 일 (결재, 에이전트·작업 관리). 권한 이름이 아니라 종류로 묻는다:
   * write 권한을 가진 기기나 에이전트가 스스로 결재하지 못하게.
   */
  assertOwner(): void {
    if (this.kind !== 'owner') throw new Forbidden('owner', '관리자만 할 수 있어요');
  }

  /**
   * 주인이나 서버 자신(명령줄·에이전트)만 하는 관리 일 (플러그인 켜기·설정·동작, 서버 키 교체, 복원).
   * assertOwner처럼 종류로 묻는다: write 권한을 가진 기기가 관리 일에 닿지 못하게.
   */
  assertOwnerOrSystem(): void {
    if (this.kind !== 'system') this.assertOwner();
  }

  /**
   * 누구의 것인가 (O5a 2026-12-23, docs/팀.md): 팀원 · 팀원의 기기 · 팀원의 일이면 그 팀원의 id, 나머지(관리자 · 서버)는 null.
   * 표의 owner_id와 같은 값이라 그대로 견준다
   */
  get ownerId(): string | null {
    return null;
  }

  /** 로그인한 사람(관리자 · 팀원)이 하는 일. 기기 · 에이전트는 403 */
  assertPerson(): void {
    if (this.kind !== 'owner' && this.kind !== 'member')
      throw new Forbidden('owner', '로그인한 사람만 할 수 있어요');
  }

  /** 로그인한 사람이 자기 것에 하는 일. 다른 사람의 것이면 403 (관리자도: 팀원의 컴퓨터는 그 팀원의 것) */
  assertOwns(ownerId: string | null): void {
    this.assertPerson();
    if (this.ownerId !== ownerId)
      throw new Forbidden('owner', '다른 사람의 것이에요. 보기만 할 수 있어요').because('not_mine');
  }

  /** 관리 화면의 정보(설정 칸, 필요한 권한 등)를 볼 수 있는가: 주인이나 서버 자신. 권한 이름이 아니라 종류로 */
  canManage(): boolean {
    return this.kind === 'owner' || this.kind === 'system';
  }

  /** 요청자의 공간. 공간이 없는 요청자(방문자)는 Forbidden */
  requireSpace(): string {
    if (!this.spaceId) throw new Forbidden('owner');
    return this.spaceId;
  }

  /**
   * 코드 러너 칸의 기기인가 (셸이 있는 일을 빌린다). 권한 이름만으로 묻지 않는다: 주인은 모든 권한을 가진다.
   * 러너가 알리는 값이 아니라 기기의 권한으로 정한다
   */
  inSandbox(): boolean {
    return this.kind === 'device' && this.can(Actor.SANDBOX);
  }

  /** 서버 러너의 기기인가 (서버 브라우저 일을 빌린다). inSandbox와 같은 규칙 */
  onServer(): boolean {
    return this.kind === 'device' && this.can(Actor.SERVER);
  }

  /** 비공개 데이터까지 볼 수 있는가 */
  canSeePrivate(): boolean {
    return this.can(Actor.READ_ALL);
  }

  /**
   * 이 요청자에게만 따로 읽기를 허락한 id인가 (작업 토큰에 봉인한 허락). 권한(read_all)과 다르다:
   * 찾기 · 목록 · 그래프에는 나오지 않고, id로 하나를 읽을 때만 본다
   */
  mayRead(_id: string): boolean {
    return false;
  }

  /** 따로 읽기를 허락받은 것이 하나라도 있는가 (id로 읽는 도구를 열지 정할 때) */
  hasReadGrants(): boolean {
    return false;
  }

  /**
   * 작업 토큰이면 그 작업의 id (플러그인 API 0.8, 2026-11-21): 에이전트가 부른 도구를 지금 하는 일에 묶는다
   * (browser-tabs의 계획 안 누르기). 작업 토큰이 살아 있는지는 MCP 입구가 호출마다 본다. 그 밖의 요청자는 null
   */
  runTask(): string | null {
    return null;
  }

  /**
   * 이 MCP 도구를 보고 부를 수 있는가 (2026-11-24, 스토어 3-3): 작업 종류가 도구 목록을 정한 작업 토큰만 그 목록으로 좁힌다
   * (커뮤니티 신고 검토: 회원이 쓴 글에 숨은 지시가 있어도 비공개 · 바깥 도구에 닿지 못하게). 권한(allows)과 함께 본다
   */
  mayUseTool(_name: string): boolean {
    return true;
  }

  toJSON(): object {
    return { kind: this.kind, spaceId: this.spaceId, id: this.id };
  }
}

/** 주인 (관리 모드) */
export class OwnerActor extends Actor {
  readonly kind = 'owner';

  constructor(spaceId: string, userId: string) {
    super(spaceId, userId);
  }

  can(): boolean {
    return true;
  }
}

/**
 * 팀원 (O5a 2026-12-23, docs/팀.md). 권한 이름으로는 아무것도 통과하지 않는다: 팀원에게 여는 일은
 * assertPerson · assertOwns로 하나씩 연다 (assertOwner는 그대로 막는다)
 */
export class MemberActor extends Actor {
  readonly kind = 'member';

  constructor(
    spaceId: string,
    private readonly userId: string,
  ) {
    super(spaceId, userId);
  }

  override get ownerId(): string {
    return this.userId;
  }

  can(): boolean {
    return false;
  }
}

/** 연결된 기기의 AI 도구 (MCP). 기기에 준 권한만 */
export class DeviceActor extends Actor {
  readonly kind = 'device';

  constructor(
    spaceId: string,
    deviceId: string,
    private readonly scopes: ReadonlySet<string>,
    /** 팀원이 연결한 기기면 그 팀원 */
    private readonly member: string | null = null,
  ) {
    super(spaceId, deviceId);
  }

  override get ownerId(): string | null {
    return this.member;
  }

  can(scope: string): boolean {
    return this.scopes.has(scope);
  }

  override toJSON(): object {
    return { ...super.toJSON(), scopes: [...this.scopes] };
  }
}

/**
 * 작업 하나를 하는 에이전트 (MCP). 그 에이전트에 정해 둔 권한만 담은 작업 토큰으로 들어온다.
 * 토큰은 서버 키로 싸서 저장하지 않는다. 작업이 살아 있는지는 호출마다 mcp 모듈이 task에 묻는다.
 */
export class AgentActor extends Actor {
  private static readonly PREFIX = 'moida_run_';
  /** 옛 이름(2026-11-28 cairn → moida 전)으로 나간 작업 토큰. 길이가 같아 같은 자리에서 자른다 */
  private static readonly OLD_PREFIX = 'cairn_run_';
  /** 다른 용도로 싼 값이 작업 토큰으로 풀리지 않게 안쪽에 붙이는 표시 */
  private static readonly PURPOSE = 'agent-run';
  readonly kind = 'agent';

  constructor(
    spaceId: string,
    agentId: string,
    readonly taskId: string,
    private readonly scopes: ReadonlySet<string>,
    /** 이 작업에만 따로 읽기를 허락한 id (주인이 고른 재료). 권한과 함께 토큰에 봉인한다 */
    private readonly reads: ReadonlySet<string> = new Set(),
    /** 이 작업이 쓸 수 있는 도구 (작업 종류가 정함). null이면 권한대로 모두 */
    private readonly tools: ReadonlySet<string> | null = null,
    /** 팀원이 맡긴 일이면 그 팀원 */
    private readonly member: string | null = null,
    /** 이 토큰을 받은 실행 (task.task_runs의 id). 이 칸이 생기기 전에 나간 토큰은 null */
    readonly runId: string | null = null,
  ) {
    super(spaceId, agentId);
  }

  override get ownerId(): string | null {
    return this.member;
  }

  /** 작업 토큰의 에이전트면 공간 · 에이전트 id가 채워진 그 요청자, 아니면 403 agent */
  static require(actor: Actor): AgentActor & { readonly spaceId: string; readonly id: string } {
    if (actor instanceof AgentActor && actor.spaceId !== null && actor.id !== null)
      return actor as AgentActor & { readonly spaceId: string; readonly id: string };
    throw new Forbidden(Actor.AGENT);
  }

  static isToken(bearer: string): boolean {
    return bearer.startsWith(AgentActor.PREFIX) || bearer.startsWith(AgentActor.OLD_PREFIX);
  }

  /** 작업 토큰을 푼다. 이 서버 키로 싼 작업 토큰이고 만료 전일 때만 */
  static open(box: SecretBox, token: string): AgentActor | null {
    if (!box.ready || !AgentActor.isToken(token)) return null;
    const opened = box.unpack(AgentActor.PURPOSE, token.slice(AgentActor.PREFIX.length));
    if (opened === null) return null;
    const v = JSON.parse(opened) as {
      spaceId: string;
      agentId: string;
      taskId: string;
      scopes: string[];
      reads?: string[];
      tools?: string[] | null;
      member?: string | null;
      run?: string | null;
    };
    const tools = Array.isArray(v.tools) ? new Set(v.tools) : null;
    return new AgentActor(
      v.spaceId,
      v.agentId,
      v.taskId,
      new Set(v.scopes),
      new Set(v.reads),
      tools,
      v.member ?? null,
      v.run ?? null,
    );
  }

  get agentId(): string {
    return this.id ?? '';
  }

  /** 작업 토큰을 만든다 */
  seal(box: SecretBox, seconds: number): string {
    const value = JSON.stringify({
      spaceId: this.spaceId,
      agentId: this.id,
      taskId: this.taskId,
      scopes: [...this.scopes],
      reads: [...this.reads],
      tools: this.tools ? [...this.tools] : null,
      member: this.member,
      run: this.runId,
    });
    return `${AgentActor.PREFIX}${box.pack(AgentActor.PURPOSE, value, seconds)}`;
  }

  can(scope: string): boolean {
    return (
      scope === Actor.AGENT ||
      scope === Actor.AGENT_OUT ||
      scope === Actor.MEMORY ||
      this.scopes.has(scope)
    );
  }

  override mayRead(id: string): boolean {
    return this.reads.has(id);
  }

  override hasReadGrants(): boolean {
    return this.reads.size > 0;
  }
  override mayUseTool(name: string): boolean {
    return this.tools === null || this.tools.has(name);
  }

  /** 쓸 도구를 좁힌 일(코드 일)인가. 그런 일은 맡긴 대화 밖을 읽지 못한다 */
  get narrowed(): boolean {
    return this.tools !== null;
  }

  override runTask(): string {
    return this.taskId;
  }

  override toJSON(): object {
    return {
      ...super.toJSON(),
      taskId: this.taskId,
      scopes: [...this.scopes],
      reads: [...this.reads],
    };
  }
}

/**
 * 주인이 결재로 허락한 동작 하나를 에이전트가 대신 실행할 때의 요청자. id는 승인한 주인이다.
 * 사람이 없는 자리(Handler)에서 주인의 규칙을 통과시키되, 어느 결재 덕분인지 값으로 남긴다.
 */
export class ApprovedActor extends Actor {
  readonly kind = 'approved';

  constructor(
    spaceId: string,
    deciderId: string,
    readonly approvalId: string,
    readonly action: string,
  ) {
    super(spaceId, deciderId);
  }

  can(scope: string): boolean {
    return scope === Actor.WRITE;
  }

  override toJSON(): object {
    return { ...super.toJSON(), approvalId: this.approvalId, action: this.action };
  }
}

/**
 * 설정 바꾸기를 제안하는 에이전트 (2026-11-15 D). task가 "설정을 읽어도 되는 에이전트"(대화 상대거나 승인 동작에
 * 설정 바꾸기를 넣어 준 것, 바깥길이 없는 것)인지 확인한 뒤에 만든다. 설정을 가진 모듈은 첫 줄에서 spaceOf로 묻는다.
 * 설정의 지금 값을 읽고 미리 해 보기(저장하지 않음)만 한다. 권한 이름으로는 아무것도 통과하지 않는다
 */
export class SettingActor extends Actor {
  readonly kind = 'setting';

  constructor(spaceId: string, agentId: string) {
    super(spaceId, agentId);
  }

  /** 확인을 거친 제안자인가. 공간을 돌려준다 */
  static spaceOf(actor: Actor): string {
    if (!(actor instanceof SettingActor)) throw new Forbidden(Actor.AGENT);
    return actor.requireSpace();
  }

  can(): boolean {
    return false;
  }
}

/** 로그인하지 않은 방문자. 공개된 것만 */
export class VisitorActor extends Actor {
  readonly kind = 'visitor';

  constructor() {
    super(null, null);
  }

  can(): boolean {
    return false;
  }
}

/** 에이전트·예약 작업처럼 사람이 아닌 서버 자신. 목록 파일에서 허락받은 일만 이 자격으로 한다 */
export class SystemActor extends Actor {
  readonly kind = 'system';

  constructor() {
    super(null, null);
  }

  /** 서버 자신(에이전트 · 예약 작업 · 명령줄)만 부르는 일의 첫 줄. 아니면 403 system */
  static require(actor: Actor): SystemActor {
    if (actor instanceof SystemActor) return actor;
    throw new Forbidden('system');
  }

  can(): boolean {
    return true;
  }
}
