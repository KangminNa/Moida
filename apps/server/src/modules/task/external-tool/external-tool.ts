import {
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  RuleViolation,
  SealedSecret,
  type SecretBox,
  TableEntity,
  type Unchecked,
  ValueList,
} from '../../platform';
import type { Agent } from '../agent/agent';
import { AiTasks } from '../ai/ai-task';
import { JobToolView } from '../task/job-tool.view';
import { Task } from '../task/task';
import {
  EXTERNAL_TOOL_AUTH,
  type ExternalToolNew,
  type ExternalToolRow,
  type ExternalToolStatus,
} from '../task.tables';
import { ExternalToolView, ProposedToolView } from './external-tool.view';
import { ExternalToolUrl } from './external-tool-url.policy';
import { LocalMcp } from './local-mcp.policy';
import { OAuthGrant } from './oauth-grant.policy';
import { OAuthMetadata } from './oauth-metadata.policy';
import { ToolCatalog } from './tool-catalog.policy';
import { ToolHeader } from './tool-header.policy';
import { ToolSecrets } from './tool-secrets.policy';

// 외부 도구 하나 (task.external_tools, 2차 7단계): 바깥 서비스의 원격 MCP 서버. 에이전트마다 허락하면 러너가 그 일에만 붙인다.
// 붙이는 길은 둘: 관리자가 콘솔에서 더하면 바로 쓴다(active). AI가 제안하면(propose_tool) proposed로 두고,
// 그 에이전트가 올린 결재(task.tool.plug)가 승인되면 active가 되고 제안한 에이전트에 붙는다.
// 토큰(머리글의 값)은 서버 키로 잠가 두고 일을 빌려 줄 때만 푼다 (jobView). 머리글이 있는데 토큰이 없으면 붙이지 않는다.
// 로그인 방식(auth, C1): header는 위의 고정 토큰, oauth는 서버가 연 OAuth 로그인으로 받은 토큰(잠금 · 갱신은 서버, 러너에는 Bearer).
// 로그인의 흐름(시작 · 돌아옴 · 연결 · 갱신)은 같은 줄의 ConnectorLogin이 버전 없이 적는다 (ExternalToolRepository.saveLogin).
// 여기서는 주소 · 방식을 바꾸면 로그인을 지우고(signOut), 일을 빌려 줄 때 접근 토큰을 건넨다(jobView)
export class ExternalTool extends TableEntity<ExternalToolRow, ExternalToolNew> {
  /** 제안한 도구를 붙이는 결재 동작 */
  static readonly PLUG = 'task.tool.plug';
  /** 결재의 대상 종류 */
  static readonly TARGET = 'external_tool';
  static readonly PROPOSED = 'proposed';
  static readonly ACTIVE = 'active';
  /** 확인할 때가 된 커넥터에 확인을 맡기는 마감 작업 (ExternalToolCheckJob). 켜기 · 고치기 · 확인 결과가 바뀌면 저장이 깨운다 */
  static readonly CHECK_JOB = 'task.external_tools.check';
  /** 끝나 가는 OAuth 토큰을 갱신하는 마감 작업 (ExternalToolRefreshJob, C1). 로그인 칸의 저장이 깨운다 */
  static readonly REFRESH_JOB = 'task.external_tools.refresh';
  static readonly OAUTH = 'oauth';
  /** 로컬(stdio) MCP: 내 컴퓨터 러너가 npm 패키지를 npx로 띄운다 (검색 S8 (a)) */
  static readonly STDIO = 'stdio';
  static readonly OFF = 'off';
  static readonly NAME_MAX = 30;
  static readonly TITLE_MAX = 60;
  static readonly NOTE_MAX = 1000;
  /** 러너 안의 MCP 서버 이름 앞부분: moida · playwright와 겹치지 않게 */
  static readonly SERVER_PREFIX = 'x-';
  private static readonly NAME = /^[a-z][a-z0-9-]{1,29}$/;

  /** 주인(또는 제안한 AI)이 정하는 칸과 그 규칙. 이름은 만들 때 한 번만 (nameOf) */
  private static readonly RULES: ColumnRules<ExternalToolRow> = {
    title: (value) => {
      const title = value.trim();
      if (title.length < 1 || title.length > ExternalTool.TITLE_MAX)
        throw new RuleViolation(`이름표는 1~${ExternalTool.TITLE_MAX}자예요`);
      return title;
    },
    url: (value) => (value === '' ? '' : ExternalToolUrl.check(value)),
    package: (value) => (value === null ? null : LocalMcp.packageOf(value)),
    args: (value) => LocalMcp.argsOf(value),
    env_names: (value) => LocalMcp.envNamesOf(value as readonly string[]),
    auth: (value) => {
      if (!ValueList.has(EXTERNAL_TOOL_AUTH, value))
        throw new RuleViolation('로그인 방식은 header(토큰) · oauth(로그인)예요');
      return value;
    },
    header_name: (value) => ToolHeader.check(value),
    oauth_scope: (value) => (value === null ? null : OAuthMetadata.scopeText(value)),
    note: (value) => {
      if (value.length > ExternalTool.NOTE_MAX)
        throw new RuleViolation(`까닭은 ${ExternalTool.NOTE_MAX}자까지예요`);
      return value;
    },
  };

  /** 관리자가 더한 도구: 바로 쓴다. 로컬(stdio)은 관리자만 더한다 (AI의 제안은 원격만) */
  static open(
    spaceId: string,
    name: string,
    fields: Partial<Unchecked<ExternalToolRow>>,
    now: Date,
    local = false,
  ): ExternalTool {
    return ExternalTool.start(spaceId, name, fields, ExternalTool.ACTIVE, null, now, local);
  }

  /** AI가 제안한 도구: 결재(task.tool.plug)를 기다린다. 토큰은 받지 않는다 (AI는 비밀을 다루지 않는다) */
  static propose(
    spaceId: string,
    agentId: string,
    name: string,
    fields: Partial<Unchecked<ExternalToolRow>>,
    now: Date,
  ): ExternalTool {
    return ExternalTool.start(spaceId, name, fields, ExternalTool.PROPOSED, agentId, now);
  }

  private static start(
    spaceId: string,
    name: string,
    fields: Partial<Unchecked<ExternalToolRow>>,
    status: ExternalToolStatus,
    proposedBy: string | null,
    now: Date,
    local = false,
  ): ExternalTool {
    const tool = new ExternalTool(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        name: ExternalTool.nameOf(name),
        title: '',
        url: '',
        header_name: null,
        secret: null,
        nonce: null,
        status,
        note: '',
        proposed_by: proposedBy,
        transport: local ? ExternalTool.STDIO : 'http',
        package: null,
        args: [],
        env_names: [],
        created_at: now,
        updated_at: now,
      },
      true,
    );
    const base = { title: '', url: '', header_name: null, note: '' };
    tool.accept({ ...base, ...fields }, ExternalTool.RULES);
    tool.settle();
    return tool;
  }

  static restore(row: ExternalToolRow): ExternalTool {
    return new ExternalTool(row);
  }

  /** 이름의 규칙: 소문자 · 숫자 · -, 2~30자, 글자로 시작 (러너의 MCP 서버 이름이 된다) */
  static nameOf(value: string): string {
    const name = value.trim();
    if (!ExternalTool.NAME.test(name))
      throw new RuleViolation(
        `이름은 영문 소문자로 시작하는 소문자 · 숫자 · - ${ExternalTool.NAME_MAX}자까지예요`,
      );
    return name;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get name(): string {
    return this.row.name;
  }

  /** 제안한 에이전트 (관리자가 더한 도구는 null) */
  get proposedBy(): string | null {
    return this.row.proposed_by;
  }

  get local(): boolean {
    return this.row.transport === ExternalTool.STDIO;
  }

  get proposed(): boolean {
    return this.row.status === ExternalTool.PROPOSED;
  }

  /** 머리글에 실을 토큰을 아직 넣지 않았다 (옛 플러그인 토큰을 넘겨받을 자리, M1) */
  get awaitsSecret(): boolean {
    const { auth, header_name, secret } = this.row;
    return auth !== ExternalTool.OAUTH && header_name !== null && !secret;
  }

  /**
   * 러너에 붙일 수 있는가: 켜져 있고, 머리글이 있으면 토큰도 있다.
   * OAuth면 로그인했고 접근 토큰이 건넬 만큼(OAuthGrant.HAND_MS) 남았다 (끝난 토큰은 건네지 않는다)
   */
  ready(now: Date): boolean {
    if (this.row.status !== ExternalTool.ACTIVE) return false;
    if (this.local) return this.row.env_names.length === 0 || this.row.env !== null;
    if (this.row.auth !== ExternalTool.OAUTH)
      return this.row.header_name === null || this.row.secret !== null;
    const until = this.row.token_expires_at?.getTime() ?? Number.POSITIVE_INFINITY;
    return !!this.row.token && until > now.getTime() + OAuthGrant.HAND_MS;
  }

  /**
   * 에이전트의 일에 붙일 수 있는가: ready이고, 도구 목록을 한 번은 받았고(받기 전에는 지우는 도구를 끌 수 없다, 2026-12-25),
   * 도구가 바뀌어 승인을 기다리지 않는다 (C3, 2026-11-25).
   * 연결 확인은 기다리는 동안에도 한다 (ready): 바뀐 것이 되돌아오면 확인이 기다림을 푼다
   */
  usable(now: Date): boolean {
    return this.ready(now) && ToolCatalog.received(this.row) && !this.row.catalog_pending;
  }

  /**
   * 연결 확인 일 하나 (tool_check, 2026-11-15 MCP 1단계). 에이전트 없이 러너가 원격 MCP에 붙어 tools/list를 받고,
   * 결과는 ExternalToolTaskHandler가 이 도구에 적는다. 붙일 수 없는 도구(꺼짐 · 제안 · 토큰 없음)는 확인하지 않는다
   */
  checkTask(now: Date): Task {
    if (!this.ready(now))
      throw new RuleViolation('켜져 있고 토큰 · 로그인이 갖춰진 MCP만 확인해요');
    const fields = {
      kind: Task.TOOL_CHECK,
      title: `MCP 확인: ${this.row.title}`,
      // 로컬(npm) 커넥터의 확인은 local_mcp를 알린 러너만 빌린다 (TaskRepository.lockNext)
      payload: { toolId: this.id, toolVersion: this.row.version ?? 1, local: this.local },
      priority: AiTasks.PRIORITY,
    };
    return Task.open(this.row.space_id, BaseEntity.newId(), fields, now);
  }

  /** 주인이 고친 칸을 적는다. 머리글을 비우면 토큰도 지우고, 주소 · 로그인 방식을 바꾸면 로그인도 지운다 */
  edit(changes: Partial<Unchecked<ExternalToolRow>>, now: Date): void {
    const { auth, url, package: pkg, env_names: names } = this.row;
    this.accept(changes, ExternalTool.RULES);
    this.settle();
    if (this.row.auth !== auth || this.row.url !== url) this.signOut();
    // 추천 커넥터가 정한 요청 권한은 그 주소의 것이다: 주소가 바뀌면 비운다 (2026-12-13)
    if (this.row.url !== url) this.put('oauth_scope', null);
    // 정한 환경 변수가 바뀌면 넣은 값은 다시 받는다 (값을 풀지 않고는 맞춰 볼 수 없다)
    if (this.row.env_names.join() !== names.join()) this.putEnv(null, null);
    // 다른 서버 · 다른 패키지면 승인한 도구 목록도 처음부터: 다음 확인의 목록이 그대로 승인한 목록이 된다.
    // 패키지면 처음 확인한 integrity도 버린다 (새 버전의 것을 다음 확인이 남긴다)
    if (this.row.package !== pkg) this.put('integrity', null);
    if (this.row.url !== url || this.row.package !== pkg) {
      this.put('catalog', []);
      this.put('catalog_pending', null);
      this.put('catalog_changed_at', null);
      this.put('checked_at', null);
      this.put('check_error', null);
    }
    this.put('updated_at', now);
  }

  /** 켜기 · 끄기. 제안은 결재로만 켠다 */
  switchTo(on: boolean, now: Date): void {
    if (this.proposed) throw new RuleViolation('제안한 도구는 승인으로 정해요');
    this.put('status', on ? ExternalTool.ACTIVE : ExternalTool.OFF);
    this.put('updated_at', now);
  }

  /** 토큰(머리글의 값)을 넣거나 바꾼다. 머리글을 먼저 정해야 한다 */
  setSecret(sealed: SealedSecret, now: Date): void {
    if (this.row.header_name === null) throw new RuleViolation('토큰을 실을 머리글을 먼저 정해요');
    this.put('secret', sealed.ciphertext);
    this.put('nonce', sealed.nonce);
    this.put('updated_at', now);
  }

  /** 로컬 커넥터의 환경 변수 값을 넣거나 바꾼다: 정한 이름만 받아 JSON 하나로 잠근다 (seal은 서버 키) */
  setEnv(
    values: Readonly<Record<string, string>>,
    seal: (text: string) => SealedSecret,
    now: Date,
  ): void {
    if (!this.local) throw new RuleViolation('환경 변수는 로컬(npm) MCP에만 넣어요');
    if (this.row.env_names.length === 0) throw new RuleViolation('환경 변수 이름을 먼저 정해요');
    const sealed = seal(LocalMcp.envValuesOf(this.row.env_names, values));
    this.putEnv(sealed.ciphertext, sealed.nonce);
    this.put('updated_at', now);
  }

  /**
   * 제안을 승인했다 (결재 task.tool.plug): 켜고 제안한 에이전트에 붙인다. 결과를 이벤트로 돌려준다.
   * 결재를 올린 뒤 바뀐 제안 · 이미 정한 제안 · 붙일 수 없는 에이전트면 실패 결과 (부른 쪽은 저장하지 않는다)
   */
  plugApproved(
    approvalId: string,
    targetVersion: number | null,
    agent: Agent | null,
    now: Date,
  ): DomainEvent {
    const problem = this.plugProblem(targetVersion, agent);
    if (problem) return ExternalTool.failed(this.row.space_id, this.id, approvalId, problem);
    agent?.plugTool(this.row.name);
    this.put('status', ExternalTool.ACTIVE);
    this.put('updated_at', now);
    return new DomainEvent('task.external_tool.plugged', 1, this.row.space_id, {
      toolId: this.id,
      name: this.row.name,
      agentId: agent?.id ?? null,
      approvalId,
      outcome: 'done',
    });
  }

  /** 붙이지 못한 결과. 도구를 찾지 못해도 작업은 끝나야 해서 도구 없이 만든다 */
  static failed(spaceId: string, toolId: string, approvalId: string, error: string): DomainEvent {
    return new DomainEvent('task.external_tool.plug_failed', 1, spaceId, {
      toolId,
      approvalId,
      outcome: 'failed',
      error,
    });
  }

  /**
   * 확인 결과 · 사용 기록을 적었다는 알림 (화면이 다시 읽는다). 이 칸들은 주인의 편집과 겨루지 않게 버전 없이 적어서
   * (ExternalToolRepository.noteCheck · noteUsage) 엔티티를 거치지 않고 이벤트만 여기서 만든다
   */
  static noted(spaceId: string, data: { toolId: string } | { names: string[] }): DomainEvent {
    return new DomainEvent('task.external_tool.noted', 1, spaceId, data);
  }

  /** 서버 키를 바꾼 뒤 지금 키로 다시 잠근다 (ToolSecrets의 짝들). 바꿨으면 true */
  reseal(box: SecretBox): boolean {
    const changed = Object.entries(ToolSecrets.resealed(this.row, box));
    for (const [c, value] of changed) this.put(c as keyof ExternalToolRow, value as never);
    return changed.length > 0;
  }

  /** 관리 화면의 한 줄. agents는 이 도구를 허락한 에이전트 (이름) */
  view(agents: readonly { id: string; name: string }[] = []): ExternalToolView {
    return new ExternalToolView(this.row, agents, ToolCatalog.shown);
  }

  /** propose_tool의 답 (AI가 이 id · version으로 결재를 올린다) */
  proposedView(): ProposedToolView {
    return new ProposedToolView(this.row);
  }

  /**
   * 러너에게 가는 모양: 토큰을 여기서만 푼다 (일을 빌려 줄 때). 봉인한 칸을 아는 곳을 이 엔티티 하나로 둔다.
   * OAuth면 접근 토큰을 Authorization: Bearer로 (러너는 머리글 하나로 받아 그대로 싣는다)
   */
  jobView(box: SecretBox): JobToolView {
    const lines = ToolCatalog.jobLines(this.row.catalog);
    return new JobToolView(
      this.row,
      ToolSecrets.headers(this.row, box),
      lines,
      ToolSecrets.env(this.row, box),
      ToolCatalog.blocked(this.row.catalog),
    );
  }

  private plugProblem(targetVersion: number | null, agent: Agent | null): string | null {
    if (!this.proposed) return '이미 정한 제안이에요';
    if (targetVersion !== null && this.version !== targetVersion)
      return `승인 요청 뒤 바뀐 제안이라 붙이지 않았어요 (요청 때 버전 ${targetVersion}, 지금 ${this.version})`;
    return agent?.toolProblem(this.row.name) ?? null;
  }

  private clearSecret(): void {
    this.put('secret', null);
    this.put('nonce', null);
  }

  /**
   * 머리글 · 토큰의 짝을 맞춘다: OAuth면 머리글을 쓰지 않고, 머리글이 없으면 토큰도 없다.
   * 로컬(stdio)은 주소 · 로그인 없이 패키지가, 원격은 패키지 · 인수 · 환경 변수 없이 주소가 있어야 한다 (DB CHECK와 같은 규칙)
   */
  private settle(): void {
    LocalMcp.assertShape(this.row);
    if (this.row.auth === ExternalTool.OAUTH && this.row.header_name !== null)
      this.put('header_name', null);
    if (this.row.header_name === null && this.row.secret !== null) this.clearSecret();
  }

  private putEnv(ciphertext: Buffer | null, nonce: Buffer | null): void {
    this.put('env', ciphertext);
    this.put('env_nonce', nonce);
  }

  private dropToken(): void {
    this.put('token', null);
    this.put('token_nonce', null);
    this.put('token_expires_at', null);
    this.put('token_refresh_at', null);
  }

  /**
   * 로그인을 모두 지운다 (주소 · 방식을 바꿨을 때): 토큰 · 로그인 서버와 등록 · 기다리는 로그인 · 실패 까닭 (ConnectorLogin의 칸).
   * 관리자가 넣은 클라이언트도 지운다: 다른 주소의 로그인 서버로 client_secret이 가지 않게 (2026-11-29)
   */
  private signOut(): void {
    this.dropToken();
    this.put('oauth', {});
    this.put('oauth_pending', null);
    this.put('oauth_error', null);
    this.put('oauth_client_id', null);
    this.put('oauth_client_secret', null);
    this.put('oauth_client_nonce', null);
  }
}
