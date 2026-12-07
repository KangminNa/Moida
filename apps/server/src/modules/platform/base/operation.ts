import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { ProjectHere, ProjectLinked } from '../directory/project-repos';
import type { RoomImage, RoomImageKept } from '../directory/room-images';
import type { LeasedWork } from '../plugin/leases';
import type { ChatSent } from '../plugin/plugin-chats';
import type { PluginSource } from '../plugin/plugin-sources';
import type { Actor } from './actor';
import { BaseRequest, type RequestFields } from './base-request';
import type { ToolAnswer } from './base-tool';
import type { Sql } from './database';
import { Forbidden } from './errors';
import type { DomainEvent } from './event';
import { type Changes, type How, type RowOf, TableWriter, type Where } from './table-query';

/** 동작의 입력 읽기: BaseRequest와 같은 칸 읽기 · 틀린 칸 모으기 */
class OperationInput extends BaseRequest {
  static of<R>(raw: unknown, build: (fields: RequestFields) => R): R {
    return BaseRequest.read(raw, build);
  }
}

// 동작 하나 (리팩토링계획 3장의 Operation: Command · Read). 기능 패키지의 서버 코드가 이것을 상속한다.
// 입구(REST · MCP)를 모른다: 입구는 목록 파일의 api · tools가 동작 이름으로 가리키고, 코어가 연다.
// 순서는 어디나 같다: 권한(allow) → 입력 모양(input) → 일(run, 쓰기면 트랜잭션 하나 안에서) → View.
// 순서는 코어(OperationRunner)가 한 곳에서 지키고, 동작은 판단과 표 읽기 · 쓰기만 적는다.
export abstract class Operation<I = unknown> {
  /** 누구나 (방문자 포함) */
  static readonly ANYONE = 'anyone';
  /** 주인만 (관리 일) */
  static readonly OWNER = 'owner';
  /** 서버 자신만: 이벤트로 도는 동작 (moida.onEvent에 넘긴 Command). REST · MCP로는 누구도 부르지 못한다 */
  static readonly SYSTEM = 'system';

  /** 패키지 안에서 유일한 이름. 목록 파일의 api · tools가 이 이름으로 가리킨다 */
  abstract readonly name: string;
  /** 부를 수 있는 사람: Operation.OWNER · Operation.ANYONE · Actor의 권한 이름 (예: Actor.RUN) */
  abstract readonly allow: string;
  /** 쓰기인가. 쓰기는 트랜잭션 하나 안에서 돌고, 남긴 이벤트는 같은 트랜잭션의 outbox로 */
  abstract readonly writes: boolean;

  /** 입력 모양 검사 (BaseRequest처럼 틀린 칸을 모아 InvalidRequest). 경로의 :id도 여기로 온다 */
  abstract input(raw: unknown): I;

  abstract run(work: Work, actor: Actor, input: I): Promise<ToolAnswer>;

  /** 입력의 칸을 읽는다 (틀린 칸을 모아 InvalidRequest). input()에서 쓴다 */
  protected fields<R>(raw: unknown, build: (fields: RequestFields) => R): R {
    return OperationInput.of(raw, build);
  }

  /** 권한 확인. 코어가 입력을 읽기 전에 부른다 */
  check(actor: Actor): void {
    if (this.allow === Operation.SYSTEM) {
      if (actor.kind !== 'system') throw new Forbidden(Operation.SYSTEM);
    } else if (this.allow === Operation.OWNER) actor.assertOwner();
    else if (this.allow !== Operation.ANYONE) actor.assertCan(this.allow);
  }
}

/** 읽기 동작 */
export abstract class Read<I = unknown> extends Operation<I> {
  readonly writes = false;
}

/** 쓰기 동작 (트랜잭션 하나) */
export abstract class Command<I = unknown> extends Operation<I> {
  readonly writes = true;
}

/** 대화 입구: 부르는 쪽의 연결(트랜잭션)에 묶인 PluginChats.send */
type ChatPort = (
  spaceId: string,
  chatId: string | null,
  requestId: string,
  text: string,
) => Promise<ChatSent>;

/** 닫힌 대상의 결재 거두기 (플러그인 API 0.21): 부르는 쪽의 연결(트랜잭션)에 묶인 PluginApprovals.withdraw */
type ApprovalPort = (spaceId: string, targetKind: string, targetId: string) => Promise<number>;

/** 결재 돌려보내기 (플러그인 API 0.31): 부르는 쪽의 연결(트랜잭션)에 묶인 PluginApprovals.sendBack */
type SendBackPort = (
  spaceId: string,
  targetKind: string,
  targetId: string,
  action: string,
  deciderId: string,
  note: string,
) => Promise<number>;

/** 출처 장부에 남기기 (플러그인 API 0.25): 부른 사람(작업 토큰)과 연결에 묶인 PluginSources.note */
type SourcePort = (source: PluginSource) => Promise<void>;

/** 일의 작업에 그림 남기기 (플러그인 API 0.32): 부른 사람에 묶인 RoomImages.keep */
type ImagePort = (image: RoomImage) => Promise<RoomImageKept | null>;

/** 프로젝트의 저장소 (플러그인 API 0.35): 부른 사람에 묶인 ProjectRepos.here, 쓰기면 트랜잭션에 묶인 link */
export interface ProjectRepoPort {
  here: () => Promise<ProjectHere | null>;
  link:
    | ((
        spaceId: string,
        projectId: string,
        repoId: string,
        replace: boolean,
      ) => Promise<ProjectLinked>)
    | null;
}

/**
 * 동작이 일하는 자리: 자기 스키마의 표만 조건 규칙으로 읽고 쓰고, 이벤트를 남긴다.
 * 그 기능만의 쿼리(표 잇기 · 모으기)는 work.sql로 쓴다 (자기 스키마만: pnpm check가 본다).
 * 다른 스키마의 표를 넘기면 실행 전에 막는다: 패키지는 코어 표에 쓰지 않는다 (객체설계 12장).
 */
export class Work extends TableWriter {
  /** 이 일에서 남긴 이벤트. 쓰기 동작이 끝나면 코어가 같은 트랜잭션의 outbox에 넣는다 */
  readonly events: DomainEvent[] = [];

  constructor(
    /** 이번 연결 (쓰기면 트랜잭션) */
    readonly sql: Sql,
    /** 패키지의 스키마. 없으면 표를 쓸 수 없다 */
    private readonly schema: string | null,
    /** 남겨도 되는 이벤트인가 (목록 파일이 정한다: 자기 이름 + 허락받은 코어 이벤트) */
    private readonly emits: (name: string) => boolean = () => false,
    /** 요청자가 지금 임대를 쥔 일 (코어의 Leases). 러너가 부른 도구를 그 일에 묶을 때 */
    private readonly lease: (id: string) => Promise<LeasedWork> = () =>
      Promise.reject(new Error('임대를 확인할 수 없어요')),
    /** 대화 입구 (플러그인 API 0.10). 목록 파일의 uses에 chat이 없으면 null */
    private readonly chat: ChatPort | null = null,
    /**
     * 부른 곳 (플러그인 API 0.11): REST로 온 요청의 IP를 한 곳으로 묶은 열쇠 (IPv6는 /64, AttemptLimiter.place).
     * 방문자가 부르는 동작이 곳마다 횟수를 셀 때 쓴다. MCP · 이벤트로 돈 일은 null
     */
    readonly place: string | null = null,
    /** 닫힌 대상의 결재 거두기 (플러그인 API 0.21). 쓰기 동작에서만 (읽기 · 테스트는 null) */
    private readonly approvals: ApprovalPort | null = null,
    /** 출처 장부 (플러그인 API 0.25, uses의 source). 허락받지 않았으면 null */
    private readonly sources: SourcePort | null = null,
    /** 결재 돌려보내기 (플러그인 API 0.31). 쓰기 동작에서만 */
    private readonly sendBacks: SendBackPort | null = null,
    /** 일의 작업에 그림 남기기 (플러그인 API 0.32). 읽기 동작에서만 (파일 저장이 트랜잭션 밖이어야 해서) */
    private readonly images: ImagePort | null = null,
    /** 프로젝트의 저장소 (플러그인 API 0.35, uses의 project:repo). 허락받지 않았으면 null */
    private readonly projects: ProjectRepoPort | null = null,
  ) {
    super();
  }

  /**
   * 에이전트가 지금 하는 일의 출처 장부에 하나를 남긴다 (플러그인 API 0.25, Moida 2 찾기, uses의 source):
   * 검색어(kind query) · 읽은 페이지(kind page). 작업 토큰으로 불린 동작이 아니면 아무것도 남지 않는다.
   * 장부는 결과의 출처 검사(이 일에서 읽은 주소인가)가 읽는다
   */
  noteSource(source: PluginSource): Promise<void> {
    if (!this.sources) throw new Error('출처 장부를 쓰려면 목록 파일의 uses에 source를 적어요');
    return this.sources(source);
  }

  /**
   * 에이전트가 지금 하는 일이 가리키는 작업에 그림 하나를 파일 결과물로 남긴다 (플러그인 API 0.32, 2026-12-06 G2):
   * 읽기 동작에서만 (파일 저장 · 짧은 트랜잭션은 작업을 가진 모듈이 연다). 같은 requestId는 한 번만.
   * 일에 작업이 없거나 작업 토큰이 아니면 그 모듈의 오류(422 no_room · 403), 작업을 가진 모듈이 없으면 null
   */
  keepImage(image: RoomImage): Promise<RoomImageKept | null> {
    if (!this.images) throw new Error('그림 남기기는 읽기 동작에서만 불러요');
    return this.images(image);
  }

  /**
   * 에이전트가 지금 하는 일이 가리키는 프로젝트와 이은 저장소 (플러그인 API 0.35, uses의 project:repo).
   * 작업 토큰이 아니거나 프로젝트가 없으면 null
   */
  projectHere(): Promise<ProjectHere | null> {
    if (!this.projects)
      throw new Error('프로젝트를 보려면 목록 파일의 uses에 project:repo를 적어요');
    return this.projects.here();
  }

  /**
   * 프로젝트에 저장소를 잇는다 (플러그인 API 0.35): 이 일과 같은 트랜잭션에서. 비었으면 잇고(linked) 같으면 그대로(same),
   * 다른 저장소가 이어져 있으면 replace(사람이 승인한 바꾸기)일 때만 바꾸고 아니면 두고 taken (원칙 3)
   */
  linkProjectRepo(
    spaceId: string,
    projectId: string,
    repoId: string,
    replace: boolean,
  ): Promise<ProjectLinked> {
    if (!this.projects?.link)
      throw new Error('프로젝트 잇기는 project:repo를 허락받은 쓰기 동작에서만 불러요');
    return this.projects.link(spaceId, projectId, repoId, replace);
  }

  /**
   * 패키지가 스스로 닫은 대상(붙잡은 클릭 · 파일 칸 …)을 가리키는 기다리는 결재를 취소한다 (플러그인 API 0.21, 2026-11-30):
   * 이 일과 같은 트랜잭션에서. 거둔 수를 돌려준다 (없으면 0, 두 번 불러도 같다). 취소뿐이라 무엇도 승인 · 실행하지 않는다
   */
  withdrawApprovals(spaceId: string, targetKind: string, targetId: string): Promise<number> {
    if (!this.approvals) throw new Error('결재 거두기는 쓰기 동작에서만 불러요');
    return this.approvals(spaceId, targetKind, targetId);
  }

  /**
   * 그 대상 · 동작의 기다리는 결재를 수정 요청으로 돌려보낸다 (플러그인 API 0.31, 2026-12-06 K3b-2): 이 일과 같은 트랜잭션에서.
   * 결재를 올린 작업이 고칠 말(note)을 받아 다시 대기열로 간다. 사람의 결정이 아니라 agent_decided로 남는다.
   * 돌려보낸 수 (기다리는 결재가 없으면 0). 승인 · 실행은 이 길로 하지 못한다 (code-github의 PR 검토)
   */
  sendBackApprovals(
    spaceId: string,
    targetKind: string,
    targetId: string,
    action: string,
    deciderId: string,
    note: string,
  ): Promise<number> {
    if (!this.sendBacks) throw new Error('결재 돌려보내기는 쓰기 동작에서만 불러요');
    return this.sendBacks(spaceId, targetKind, targetId, action, deciderId, note);
  }

  /**
   * 관리자의 대화에 말 하나 (플러그인 API 0.10, uses의 chat): 이 일과 같은 트랜잭션에서.
   * chatId가 없거나 그 대화가 없거나 휴지통이면 새 대화를 연다. 같은 requestId는 한 번만 (응답을 놓쳐 다시 와도 같다).
   * 관리자가 이어 둔 계정에서 온 말인지는 패키지가 확인한다. 결재는 이 길로 하지 못한다
   */
  sendChat(
    spaceId: string,
    chatId: string | null,
    requestId: string,
    text: string,
  ): Promise<ChatSent> {
    if (!this.chat) throw new Error('대화 입구를 쓰려면 목록 파일의 uses에 chat을 적어요');
    return this.chat(spaceId, chatId, requestId, text);
  }

  /** 요청자(러너)가 지금 임대를 쥔 일. 쥐고 있지 않으면 코어가 거절한다 (RuleViolation · NotFound) */
  leased(id: string): Promise<LeasedWork> {
    return this.lease(id);
  }

  override rows<T extends PgTable>(
    table: T,
    where: Where<RowOf<T>>,
    how?: How<RowOf<T>>,
  ): Promise<RowOf<T>[]> {
    this.own(table);
    return super.rows(table, where, how);
  }

  override row<T extends PgTable>(
    table: T,
    where: Where<RowOf<T>>,
    how?: How<RowOf<T>>,
  ): Promise<RowOf<T> | null> {
    this.own(table);
    return super.row(table, where, how);
  }

  override exists<T extends PgTable>(table: T, where: Where<RowOf<T>>): Promise<boolean> {
    this.own(table);
    return super.exists(table, where);
  }

  override insertRows<T extends PgTable>(
    table: T,
    rows: Partial<RowOf<T>> | readonly Partial<RowOf<T>>[],
  ): Promise<void> {
    this.own(table);
    return super.insertRows(table, rows);
  }

  override updateRows<T extends PgTable>(
    table: T,
    changes: Changes<RowOf<T>>,
    where: Where<RowOf<T>>,
  ): Promise<number> {
    this.own(table);
    return super.updateRows(table, changes, where);
  }

  override deleteRows<T extends PgTable>(table: T, where: Where<RowOf<T>>): Promise<number> {
    this.own(table);
    return super.deleteRows(table, where);
  }

  override pageOf<R>(
    rows: readonly R[],
    size: number,
    cursorOf: (last: R) => string | null,
  ): { items: R[]; next: string | null } {
    return super.pageOf(rows, size, cursorOf);
  }

  /** 이벤트를 남긴다 (쓰기 동작만. 커밋과 함께 나간다). 허락받지 않은 이름은 실행 중에 막는다 */
  record(event: DomainEvent): void {
    if (!this.emits(event.name))
      throw new Error(
        `기능 패키지가 남길 수 없는 이벤트예요: ${event.name} (자기 이름은 plugin.${this.schema ?? '<스키마>'}.…)`,
      );
    this.events.push(event);
  }

  private own(table: PgTable): void {
    const schema = getTableConfig(table).schema ?? 'public';
    if (schema !== this.schema)
      throw new Error(`기능 패키지는 자기 스키마(${this.schema ?? '없음'})의 표만 써요: ${schema}`);
  }
}
