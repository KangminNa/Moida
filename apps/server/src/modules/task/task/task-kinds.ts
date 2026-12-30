import { RuleViolation } from '../../platform';
import type { AgentRow } from '../task.tables';
import KINDS from '../task-kinds.json';

/** 러너에게 보이는 에이전트의 칸 (JobView가 받는 모양) */
interface JobAgent
  extends Readonly<Pick<AgentRow, 'id' | 'name' | 'role' | 'tool' | 'model' | 'effort'>> {
  readonly lead: boolean;
}

// 작업 종류 한 파일 (리팩토링 R3a, task/task-kinds.json): 종류마다
//   scopes     맡을 에이전트에게 있어야 하는 권한 (없으면 누구나)
//   skill      러너에게 함께 보내는 스킬 (skills/<이름>)
//   delegable  split로 맡길 수 있다
//   sandboxed  셸이 있는 코드 러너 칸에서만 돈다 (칸은 이 일만 받는다)
//   agentless  에이전트 · 작업 토큰 없이 러너가 바로 돈다 (연결 확인 · 로그인 · 커넥터 확인)
//   plugin     이 일에 꼭 있어야 하는 플러그인과 그 도구 (러너가 일을 시작하며 부른다). 동작하지 않으면 만들지 않는다 (assertReady)
//   tools      작업 토큰이 보고 부를 수 있는 MCP 도구 (없으면 권한대로 모두). 바깥에서 온 글을 읽는 일에서 비공개 · 바깥 도구를
//              닫는다 (Actor.mayUseTool). code: 저장소의 글에 속아도 다른 세션 · 파일 · 연결에 닿지 않게 (2026-12-25).
//              이런 일은 자기 대화만 읽는다 (AgentActor.narrowed, ChatReadQuery)
//   settings   이 일에서 propose_setting으로 제안할 수 있는 설정 (있으면 그것만, 대표 · 승인 동작과 상관없이. 신고 검토는 moderation)
//   agent      "lead"면 담당을 비워 맡겨도 공간의 대표(Moda)가 맡는다 (만들 때 정함, 2026-12-04 검색 S3에 처음 썼다. 지금 쓰는 종류는 없다)
//   billing    "api_key"면 API 키로 로그인한 엔진에서만 빌려 준다 (구독 자격은 남에게 여는 쓰임에 쓰지 않는다, 원칙 9)
//   reads      payload의 이 칸들(id 글자)을 작업 토큰의 읽기 허락으로 봉인한다 (그 일의 대상 하나에만 닿게, 검색 글 일의 writeId)
//   target     "required"면 대상(target_kind)이 있어야 만들고 맡긴다 (assertTarget, 2026-12-06 B4: browse는 사이트 일만, 둘러보기는 없앴다)
// Task는 여기서 목록을 만든다. 시험이 권한 이름 · 스킬 폴더를 맞춰 보고, 러너 시험이 러너가 아는 종류가 다 있는지 본다.
// 종류를 더하면: 이 파일 한 줄 + 그 일을 하는 러너 단계 · 스킬 (task/CLAUDE.md)

/** 작업 종류 이름 (task-kinds.json의 열쇠) */
export type TaskKind = keyof typeof KINDS;

// biome-ignore lint/complexity/noStaticOnlyClass: 작업 종류의 목록을 한 파일에서 만드는 한 곳
export class TaskKinds {
  private static readonly ALL = KINDS as Readonly<
    Record<
      TaskKind,
      {
        scopes?: readonly string[];
        skill?: string;
        delegable?: boolean;
        sandboxed?: boolean;
        agentless?: boolean;
        plugin?: { name: string; tool: string };
        tools?: readonly string[];
        settings?: readonly string[];
        agent?: string;
        reads?: readonly string[];
        billing?: 'api_key';
        target?: 'required';
      }
    >
  >;
  static readonly NAMES = Object.keys(TaskKinds.ALL) as readonly TaskKind[];
  static readonly AGENTLESS: readonly string[] = TaskKinds.NAMES.filter(
    (k) => TaskKinds.ALL[k].agentless,
  );
  static readonly SANDBOXED: readonly string[] = TaskKinds.NAMES.filter(
    (k) => TaskKinds.ALL[k].sandboxed,
  );
  /** split로 맡길 수 있는 종류 */
  static readonly DELEGABLE: readonly string[] = TaskKinds.NAMES.filter(
    (k) => TaskKinds.ALL[k].delegable,
  );
  /** 종류 → 스킬 이름 (스킬이 있는 종류만) */
  static readonly SKILLS: Readonly<Record<string, string>> = Object.fromEntries(
    TaskKinds.NAMES.flatMap((k) => {
      const skill = TaskKinds.ALL[k].skill;
      return skill ? [[k, skill]] : [];
    }),
  );
  /** 이 일이 까는 스킬: 그 종류의 기본 스킬. 없으면 null (지시만으로 일한다) */
  static skillOf(kind: string, _payload: Readonly<Record<string, unknown>>): string | null {
    return TaskKinds.SKILLS[kind] ?? null;
  }

  /** 일 종류의 이름인가 (스킬의 moida-kinds · 제안의 roles를 거를 때) */
  /**
   * 일이 도는 컴퓨터 (M2 2026-12-20, docs/허브.md 5h): 대화의 대상 컴퓨터(허브 id)가 있으면 그 컴퓨터의 Moida 앱 러너가 빌린다.
   * 일반 일(general)만: 코드 칸 · 서버 브라우저 · 에이전트 없는 일은 늘 서버에서 돈다. null이면 서버 러너.
   * 막 만든 엔티티는 표 기본값 칸이 비어(undefined) 올 수 있어 null로 맞춘다 (드라이버가 undefined를 받지 않는다)
   */
  static runsOnOf(kind: string, hubId: string | null | undefined): string | null {
    return kind === 'general' ? (hubId ?? null) : null;
  }

  static has(name: string): boolean {
    return (TaskKinds.NAMES as readonly string[]).includes(name);
  }

  /** 담당을 비워도 대표가 맡는 종류인가 */
  static forLead(kind: string): boolean {
    return (TaskKinds.ALL as Record<string, { agent?: string }>)[kind]?.agent === 'lead';
  }

  /** 작업 토큰의 읽기 허락으로 봉인할 payload의 id들 (task-kinds.json의 reads) */
  static readsOf(kind: string, payload: Readonly<Record<string, unknown>>): string[] {
    const keys =
      (TaskKinds.ALL as Record<string, { reads?: readonly string[] }>)[kind]?.reads ?? [];
    return keys.flatMap((k) => {
      const value = payload[k];
      if (typeof value === 'string') return [value];
      // 글자 목록이면 낱낱이 (찾기의 로그인 허락 loginGrants, 2026-12-12)
      return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    });
  }

  /**
   * 새것이 와서 저절로 시작한 회차(docs/허브.md 8p장)인가. 읽은 글에 숨은 지시가 있어도 할 수 있는 일이 없게
   * 앞 회차 읽기 · 진행 적기 · 할 일 카드 만들기만 준다: 나누기 · 승인 요청 · 스케줄 · 컴퓨터 · 바깥 도구가 없다
   */
  static arrived(payload: Readonly<Record<string, unknown>> | null): boolean {
    return TaskKinds.pull(payload) === 'arrive';
  }

  /** 지켜보던 대화창에 상대의 새 말이 와서 시작한 회차 (docs/허브.md 5z-3장). 상대의 말도 남이 쓴 글이라 읽기와 답하기만 준다 */
  static heard(payload: Readonly<Record<string, unknown>> | null): boolean {
    return TaskKinds.pull(payload) === 'reply';
  }

  /** 사람이 아니라 남이 쓴 글이 시작한 회차인가. 숨은 지시를 따라도 바꿀 수 있는 것이 없게 도구 · MCP · 고치는 회차를 주지 않는다 */
  static outside(payload: Readonly<Record<string, unknown>> | null): boolean {
    return TaskKinds.arrived(payload) || TaskKinds.heard(payload);
  }

  private static pull(payload: Readonly<Record<string, unknown>> | null): unknown {
    return (payload?.chat as { pull?: unknown } | undefined)?.pull;
  }

  private static readonly ARRIVED_TOOLS: ReadonlySet<string> = new Set([
    'chat_read',
    'note_progress',
    'todo_offer',
  ]);

  private static readonly HEARD_TOOLS: ReadonlySet<string> = new Set([
    'chat_read',
    'note_progress',
    'session_cards',
    'session_plan',
    'session_find',
    'session_outline',
    'session_read',
  ]);

  /** 작업 토큰에 봉인할 것: 볼 도구(없으면 null = 모두) · 더할 읽기 허락 */
  static tokenOf(
    kind: string,
    payload: Readonly<Record<string, unknown>>,
  ): [ReadonlySet<string> | null, string[]] {
    const tools = TaskKinds.arrived(payload)
      ? TaskKinds.ARRIVED_TOOLS
      : TaskKinds.heard(payload)
        ? TaskKinds.HEARD_TOOLS
        : TaskKinds.toolsOf(kind);
    return [tools, TaskKinds.readsOf(kind, payload)];
  }

  /** API 키로 로그인한 엔진에서만 도는 종류인가 */
  static apiKeyOnly(kind: string): boolean {
    return (TaskKinds.ALL as Record<string, { billing?: string }>)[kind]?.billing === 'api_key';
  }

  /** 그 일이 API 키로 로그인한 엔진에서만 도는가 (러너에게 빌려 줄 때, JobService.lease) */
  static paidByKey(task: { is(kind: string): boolean }): boolean {
    return TaskKinds.NAMES.some((kind) => TaskKinds.apiKeyOnly(kind) && task.is(kind));
  }

  /**
   * 러너에게 보이는 일의 에이전트. 도구를 좁힌 일(검토 · 회고 · 찾기)과 나눠 띄운 Moda(깊이 1 이상, 2026-12-14 Moda 하나)는
   * 대표가 맡아도 lead 단락(대화 · 받을 것 · 설정 제안)을 받지 않는다: 회차의 일이 아니다
   */
  static jobAgent<A extends JobAgent>(
    kind: string,
    depth: number,
    agent: A | null,
    payload: Readonly<Record<string, unknown>> | null = null,
  ): JobAgent | null {
    const whole = TaskKinds.maySplit(kind) && depth === 0 && !TaskKinds.outside(payload);
    if (!agent?.lead || whole) return agent;
    const { id, name, role, tool, model, effort } = agent;
    return { id, name, role, tool, model, effort, lead: false };
  }

  /** 그 종류의 일에서 제안할 수 있는 설정. 정하지 않은 종류는 null (대표 · 승인 동작으로 정한다) */
  static settingsOf(kind: string): readonly string[] | null {
    return (
      (TaskKinds.ALL as Record<string, { settings?: readonly string[] }>)[kind]?.settings ?? null
    );
  }

  /** 이 일이 정해 둔 설정을 제안하는 종류인가 (그 에이전트는 승인 동작 없이 설정 바꾸기를 올린다) */
  static proposes(task: { is(kind: TaskKind): boolean }): boolean {
    return TaskKinds.NAMES.some((k) => TaskKinds.settingsOf(k) !== null && task.is(k));
  }

  /** 그 종류의 작업 토큰이 쓸 도구. 좁히지 않는 종류는 null (권한대로 모두) */
  static toolsOf(kind: string): ReadonlySet<string> | null {
    const tools = (TaskKinds.ALL as Record<string, { tools?: readonly string[] }>)[kind]?.tools;
    return tools ? new Set(tools) : null;
  }

  /** 도구를 좁힌 종류라도 나누기(split)를 가졌으면 나눌 수 있다. 좁히지 않은 종류는 늘 */
  static maySplit(kind: string): boolean {
    return TaskKinds.toolsOf(kind)?.has('split') ?? true;
  }

  /** 종류 → 필요한 권한 (권한이 있어야 하는 종류만) */
  static readonly SCOPES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
    TaskKinds.NAMES.flatMap((k) => {
      const scopes = TaskKinds.ALL[k].scopes;
      return scopes ? [[k, scopes]] : [];
    }),
  );

  /**
   * 목록(task-kinds.json)에 없는 종류면 RuleViolation. 받아 두면 어느 러너도 맡지 않아 queued로 남는다
   * (2026-12-17: 지운 make 종류를 그대로 받던 것을 러너 통합 시험이 찾았다)
   */
  static assertKnown(kinds: readonly string[]): void {
    for (const kind of kinds)
      if (!TaskKinds.has(kind)) throw new RuleViolation(`없는 일 종류예요: ${kind}`);
  }

  /**
   * 그 종류에 꼭 있어야 하는 플러그인이 동작하는가 (running: 동작 중인 기능 패키지의 도구, PluginRegistry.packageTools).
   * 아니면 RuleViolation: 러너가 빌려 가 "도구가 없어요"로 실패하기 전에, 맡기는 쪽(관리자 · 팀장)이 까닭을 바로 받는다 (2026-11-21)
   */
  static assertReady(kinds: readonly string[], running: readonly { name: string }[]): void {
    for (const kind of kinds) {
      const plugin = (TaskKinds.ALL as Record<string, { plugin?: { name: string; tool: string } }>)[
        kind
      ]?.plugin;
      if (plugin && !running.some((t) => t.name === plugin.tool))
        throw new RuleViolation(
          `${kind} 일은 ${plugin.name} 플러그인이 동작해야 해요. 설정 › 플러그인에서 켜 주세요`,
        );
    }
  }

  /**
   * 대상이 꼭 있어야 하는 종류(task-kinds.json의 target)를 대상 없이 만들거나 맡기면 RuleViolation.
   * browse는 사이트 일만 한다 (2026-12-06 B4: 둘러보기를 없앴다). 위임에서는 이 화면 참조로 채운 뒤에 본다
   */
  static assertTarget(orders: readonly { kind: string; targetKind: unknown }[]): void {
    for (const { kind, targetKind } of orders) {
      const need = (TaskKinds.ALL as Record<string, { target?: string }>)[kind]?.target;
      if (need === 'required' && (typeof targetKind !== 'string' || targetKind === ''))
        throw new RuleViolation(
          `${kind} 일은 사이트가 있어야 해요 (browser_sites에서 고르거나, 관리자가 이 화면에서 맡겨요)`,
        );
    }
  }
}
