import { Injectable } from '@nestjs/common';
import { type Actor, SystemActor } from '../base/actor';
import { BaseService } from '../base/base-service';
import type { ToolAnswer } from '../base/base-tool';
import { Database, type Sql } from '../base/database';
import { NotFound, RuleViolation } from '../base/errors';
import { Work } from '../base/operation';
import { Outbox } from '../base/outbox';
import { ProjectRepos } from '../directory/project-repos';
import { RoomImages } from '../directory/room-images';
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
  constructor(
    db: Database,
    private readonly registry: PluginRegistry,
    private readonly leases: Leases,
    private readonly chats: PluginChats,
    private readonly approvals: PluginApprovals = new PluginApprovals(),
    private readonly sources: PluginSources = new PluginSources(),
    private readonly images: RoomImages = new RoomImages(),
    private readonly projectRepos: ProjectRepos = new ProjectRepos(),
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
  ): Promise<ToolAnswer> {
    const at = this.registry.operationAt(plugin, method, path);
    if (!at) throw this.missing(plugin, `${method} /api/p/${plugin}/${path}`);
    return this.run(actor, at.found, { ...raw, ...at.params }, place);
  }

  /**
   * 경로를 찾지 못한 까닭 (2026-12-06): 들어 있는 플러그인이 멈춘 것이면 그 까닭을 말한다.
   * 새 권한(uses)이 붙은 판으로 올리면 다시 허락하기 전까지 멈춰서 경로가 모두 "없는 경로"로 보였다
   */
  private missing(plugin: string, route: string): Error {
    const manifest = this.registry.manifest(plugin);
    if (!manifest) return new NotFound(`없는 경로예요: ${route}`);
    const state = this.registry.state(plugin);
    const problem = this.registry.problem(plugin);
    if (!state?.enabled)
      return new RuleViolation(`${plugin} 플러그인이 꺼져 있어요 (설정 › 플러그인)`).because(
        'plugin_off',
      );
    if (!state.isActiveFor(manifest))
      return new RuleViolation(
        `${plugin} 플러그인의 새 권한을 허락해야 해요 (설정 › 플러그인 › 다시 허락)`,
      ).because('plugin_grant');
    if (problem)
      return new RuleViolation(`${plugin} 플러그인이 동작하지 못해요: ${problem}`).because(
        'plugin_problem',
      );
    return new NotFound(`없는 경로예요: ${route}`);
  }

  /**
   * 동작 하나를 순서대로 돌린다. place: REST로 온 요청의 곳 (플러그인 API 0.11, MCP는 null)
   */
  async run(
    actor: Actor,
    found: PackageOperation,
    raw: unknown,
    place: string | null = null,
  ): Promise<ToolAnswer> {
    const { operation, manifest } = found;
    operation.check(actor);
    const input = operation.input(raw);
    const emits = (name: string) => manifest.emits(name);
    const leased = (id: string) => this.leases.of(actor, id);
    // 출처 장부 (0.25): 허락받은 패키지만, 부른 사람의 작업에 (이 연결에서)
    const via = `plugin:${manifest.name}`;
    const sourcesOn = (sql: Sql) =>
      manifest.allows('source')
        ? (source: PluginSource) => this.sources.note(sql, actor, via, source)
        : null;
    // 프로젝트의 저장소 (0.35): 허락받은 패키지만, 부른 사람으로 (잇기는 쓰기 동작의 트랜잭션에서만)
    const projectsOn = (sql: Sql | null) =>
      manifest.allows('project:repo')
        ? {
            here: () => this.projectRepos.here(actor),
            link: sql
              ? (spaceId: string, projectId: string, repoId: string, replace: boolean) =>
                  this.projectRepos.link(sql, spaceId, projectId, repoId, replace)
              : null,
          }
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
          null,
          sourcesOn(this.db.sql),
          null,
          // 일의 작업에 그림 남기기 (0.32): 읽기 동작에서만, 부른 사람으로 (남기기는 작업을 가진 모듈의 권한 확인을 거친다)
          (image) => this.images.keep(actor, image),
          projectsOn(null),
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
      // 결재 돌려보내기 (0.31): 쓰기 동작이면 모두, 같은 트랜잭션에서 (수정 요청뿐이라 허락을 따로 받지 않는다)
      const sendBack = (
        spaceId: string,
        kind: string,
        id: string,
        action: string,
        by: string,
        note: string,
      ) => this.approvals.sendBack(tx, spaceId, kind, id, action, by, note);
      const work = new Work(
        tx,
        manifest.schema,
        emits,
        leased,
        chat,
        place,
        withdraw,
        sourcesOn(tx),
        sendBack,
        null,
        projectsOn(tx),
      );
      const answer = await operation.run(work, actor, input);
      await new Outbox(tx).publish(work.events);
      return answer;
    });
  }
}
