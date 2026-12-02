import { Injectable } from '@nestjs/common';
import { type Actor, OwnerActor, SystemActor, VisitorActor } from '../base/actor';
import { BaseService } from '../base/base-service';
import type { ToolAnswer } from '../base/base-tool';
import { Database, type Sql } from '../base/database';
import { NotFound } from '../base/errors';
import { Operation, Work } from '../base/operation';
import { Outbox } from '../base/outbox';
import { Lookups } from '../directory/lookups';
import { Leases } from './leases';
import { PluginApprovals } from './plugin-approvals';
import { PluginChats } from './plugin-chats';
import type { PackageOperation } from './plugin-context';
import { PluginRegistry } from './plugin-registry';
import { type PluginSource, PluginSources } from './plugin-sources';

// 기능 패키지의 동작을 돌리는 곳 (REST · MCP 입구가 함께 부른다). 순서는 여기 한 곳에서 지킨다:
// 권한 → 입력 모양 → 일(쓰기면 트랜잭션 하나, 남긴 이벤트는 같은 트랜잭션의 outbox로) → View.
// 동작 중인 패키지(켜졌고 허락한 확장 지점 안)의 동작만 찾는다. 꺼지면 경로 · 도구가 바로 없는 것과 같다.
@Injectable()
export class PackageService extends BaseService {
  /** 기능 패키지가 물을 수 있는 코어의 읽기 (플러그인 API 0.13). 방문자에게 보이는 것만 돌려주는 종류만 둔다 */
  static readonly LOOKUPS: readonly string[] = [
    'app',
    'app-id',
    'app-url',
    'news-address',
    'member-address',
    'member-news-address',
    'member-name',
    'post-public',
  ];
  /**
   * 서버 자신으로만 묻는 읽기 (0.15, 2026-11-27): 소식 메일을 받기로 한 계정의 메일. 이벤트 · 반복 작업(SYSTEM)에서만 되고,
   * 관리자 · 에이전트 · 방문자의 동작에서는 막는다 (회원 메일이 화면 · 도구로 새지 않게)
   */
  static readonly SYSTEM_LOOKUPS: readonly string[] = [
    'news-address',
    'member-address',
    'member-news-address',
  ];
  /**
   * 관리자의 동작(과 서버 자신)에서만 묻는 읽기 (0.23, 2026-12-01): 회원 id → 닉네임 (앱 관리 › 구독자 탭).
   * 방문자 · 에이전트 · 앱 함수의 동작에서는 막는다 (회원 id와 닉네임을 잇지 못하게)
   */
  static readonly OWNER_LOOKUPS: readonly string[] = ['member-name'];
  constructor(
    db: Database,
    private readonly registry: PluginRegistry,
    private readonly leases: Leases,
    private readonly chats: PluginChats,
    private readonly lookups: Lookups,
    private readonly approvals: PluginApprovals = new PluginApprovals(),
    private readonly sources: PluginSources = new PluginSources(),
  ) {
    super(db);
    registry.useOwnRunner((found, input) => this.run(new SystemActor(), found, input));
  }

  /** REST: /api/p/<패키지>/<경로>. 경로의 :id 같은 값은 입력에 더한다 */
  call(
    actor: Actor,
    plugin: string,
    method: string,
    path: string,
    raw: object,
    place: string | null = null,
    appId: string | null = null,
  ): Promise<ToolAnswer> {
    const at = this.registry.operationAt(plugin, method, path);
    // 앱 함수만 부르는 동작 (0.19)은 REST로 없는 경로와 같다 (곳 · 앱을 꾸며 부르지 못하게)
    if (!at || at.found.operation.allow === Operation.FUNCTION)
      throw new NotFound(`없는 경로예요: ${method} /api/p/${plugin}/${path}`);
    return this.run(actor, at.found, { ...raw, ...at.params }, place, appId);
  }

  /**
   * 앱 함수가 붙인 모듈의 동작 (moida.module(패키지).이름, 2026-11-29, docs/앱함수.md 4장): 목록 파일 api에 있는 동작을
   * 앱 화면과 같은 방문자의 눈으로 (Operation.ANYONE · FUNCTION만, 관리 · 승인이 필요한 동작은 없는 것과 같다). appId는 부른 함수의 앱
   */
  callNamed(
    plugin: string,
    name: string,
    raw: object,
    place: string,
    appId: string,
    /** 그 앱의 공간 (0.22, 앱 함수만 안다) */
    appSpaceId: string | null = null,
  ): Promise<ToolAnswer> {
    const found = this.registry.apiOperation(plugin, name);
    const allow = found?.operation.allow;
    if (!found || (allow !== Operation.ANYONE && allow !== Operation.FUNCTION))
      throw new NotFound(`없는 모듈 동작이에요: ${plugin}.${name}`);
    return this.run(new VisitorActor(), found, raw, place, appId, appSpaceId);
  }

  /**
   * 동작 하나를 순서대로 돌린다. place: REST로 온 요청의 곳 (플러그인 API 0.11, MCP는 null),
   * appId: 앱 도메인 · 공통 앱 도메인으로 온 요청의 앱 (0.17, 그 밖은 null)
   */
  async run(
    actor: Actor,
    found: PackageOperation,
    raw: unknown,
    place: string | null = null,
    appId: string | null = null,
    appSpaceId: string | null = null,
  ): Promise<ToolAnswer> {
    const { operation, manifest } = found;
    operation.check(actor);
    const input = operation.input(raw);
    const emits = (name: string) => manifest.emits(name);
    const leased = (id: string) => this.leases.of(actor, id);
    // 코어의 읽기 (0.13): 허락받은 종류만, 방문자의 눈으로 (공개된 것만)
    const lookup = (kind: string, ids: readonly string[]) => {
      if (!PackageService.LOOKUPS.includes(kind) || !manifest.allows(`lookup:${kind}`))
        throw new Error(`허락받지 않은 코어의 읽기예요: ${kind} (uses에 lookup:${kind})`);
      if (PackageService.OWNER_LOOKUPS.includes(kind)) {
        if (!(actor instanceof OwnerActor) && !(actor instanceof SystemActor))
          throw new Error(`관리자의 동작에서만 묻는 읽기예요: ${kind}`);
        return this.lookups.visible(kind, actor, ids);
      }
      if (!PackageService.SYSTEM_LOOKUPS.includes(kind))
        return this.lookups.visible(kind, new VisitorActor(), ids);
      if (!(actor instanceof SystemActor))
        throw new Error(`서버 자신의 동작에서만 묻는 읽기예요: ${kind}`);
      return this.lookups.visible(kind, actor, ids);
    };
    // 출처 장부 (0.25): 허락받은 패키지만, 부른 사람의 작업에 (이 연결에서)
    const via = `plugin:${manifest.name}`;
    const sourcesOn = (sql: Sql) =>
      manifest.allows('source')
        ? (source: PluginSource) => this.sources.note(sql, actor, via, source)
        : null;
    if (!operation.writes)
      return operation.run(
        new Work(
          this.db.sql,
          manifest.schema,
          emits,
          leased,
          null,
          place,
          lookup,
          appId,
          null,
          appSpaceId,
          sourcesOn(this.db.sql),
        ),
        actor,
        input,
      );
    return this.transaction(async (tx) => {
      // 대화 입구 (0.10): 허락받은 쓰기 동작만, 같은 트랜잭션에서
      const chat = manifest.allows('chat')
        ? (spaceId: string, chatId: string | null, requestId: string, text: string) =>
            this.chats.send(tx, spaceId, chatId, requestId, text)
        : null;
      // 닫힌 대상의 결재 거두기 (0.21): 쓰기 동작이면 모두, 같은 트랜잭션에서 (취소뿐이라 허락을 따로 받지 않는다)
      const withdraw = (spaceId: string, kind: string, id: string) =>
        this.approvals.withdraw(tx, spaceId, kind, id);
      const work = new Work(
        tx,
        manifest.schema,
        emits,
        leased,
        chat,
        place,
        lookup,
        appId,
        withdraw,
        appSpaceId,
        sourcesOn(tx),
      );
      const answer = await operation.run(work, actor, input);
      await new Outbox(tx).publish(work.events);
      return answer;
    });
  }
}
