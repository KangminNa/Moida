import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Conflict,
  Database,
  HubFolders,
  NotFound,
  type RepoShip,
} from '../../platform';
import { HubQuery } from '../computer/hub.query';
import type { WorkspaceRow } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import { Workspace } from './workspace';
import type { RepoLookInput } from './workspace.input';
import { type RepoState, RepoView, WorkspaceListView, WorkspaceView } from './workspace.view';

// 작업 공간 읽기 (O2 2026-12-22, docs/허브.md 5n). 표의 줄과, 켜진 컴퓨터의 앱에 물은 저장소 상태. 그 컴퓨터의 주인만 (O5a)
@Injectable()
export class WorkspaceQuery extends BaseQuery {
  /** 앱의 답을 기다리는 시간 (큰 저장소의 git status) */
  private static readonly LOOK_MS = 10_000;

  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  /** 고른 폴더가 사본을 만들 수 있는 저장소인가. 컴퓨터가 꺼져 있으면 409 offline */
  async repo(actor: Actor, req: RepoLookInput): Promise<RepoView> {
    actor.assertPerson();
    const path = HubFolders.normalize(req.path);
    Workspace.assertGranted(await this.hubs.folders(actor, req.hubId), path);
    const wish = req.repo === null || !this.links.takes(req.hubId) ? {} : { repo: req.repo };
    const repo = await this.look(req.hubId, path, null, wish);
    if (repo === null) throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    return new RepoView(path, repo);
  }

  async list(actor: Actor, hubId: string): Promise<WorkspaceListView> {
    actor.assertPerson();
    await this.hubs.gateOf(actor, hubId);
    return new WorkspaceListView(
      await this.sql<WorkspaceRow[]>`
        SELECT * FROM hub.workspaces
        WHERE space_id = ${actor.requireSpace()} AND hub_id = ${hubId} AND state <> 'removed'
        ORDER BY created_at DESC, id DESC`,
    );
  }

  /** 사본 하나. 컴퓨터가 켜져 있으면 바뀐 파일 수 · 새 커밋 수도 */
  async one(actor: Actor, id: string): Promise<WorkspaceView> {
    actor.assertPerson();
    const row = await this.rowOf(actor.requireSpace(), id);
    if (!row) throw new NotFound('사본을 찾을 수 없어요');
    await this.hubs.gateOf(actor, row.hub_id);
    const live =
      row.state === 'ready' && row.path !== null
        ? await this.look(row.hub_id, row.path, row.base)
        : null;
    return new WorkspaceView(row, live?.git ? live : null);
  }

  /** 사본의 지금 커밋과 커밋하지 않은 파일 수. 묻지 않거나 컴퓨터가 꺼져 있으면 null. 없는 사본이면 404 (O4c) */
  async standing(spaceId: string, id: string, ask: boolean): Promise<RepoState | null> {
    const row = await this.rowOf(spaceId, id);
    if (!row) throw new NotFound('사본을 찾을 수 없어요');
    if (!ask || row.state !== 'ready' || row.path === null) return null;
    const live = await this.look(row.hub_id, row.path, null);
    return live?.git ? live : null;
  }

  /** more개를 더 둘 수 있는가 (platform HubFolders, 새 대화를 열기 전 · 일을 나누기 전). 만들지 못한 나눈 사본은 세지 않는다 */
  async assertRoom(actor: Actor, hubId: string, more = 1): Promise<void> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.workspaces
      WHERE space_id = ${actor.requireSpace()} AND hub_id = ${hubId} AND state <> 'removed'
        AND NOT (state = 'failed' AND parent_id IS NOT NULL)`;
    Workspace.assertRoom((row?.n ?? 0) + more - 1);
  }

  /** 준비된 사본의 경로 (platform HubFolders, task의 처리기). 준비되지 않았으면 null */
  async pathOf(spaceId: string, id: string): Promise<string | null> {
    const row = await this.rowOf(spaceId, id);
    return row?.state === 'ready' ? row.path : null;
  }

  private async rowOf(spaceId: string, id: string): Promise<WorkspaceRow | null> {
    const [row] = await this.sql<WorkspaceRow[]>`
      SELECT * FROM hub.workspaces WHERE space_id = ${spaceId} AND id = ${id}`;
    return row ?? null;
  }

  /** 원격 브랜치에서 사본을 만들 수 있는 컴퓨터인가 (platform HubRepos, O5c) */
  assertTakes(hubId: string): void {
    if (!this.links.online(hubId))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    if (!this.links.takes(hubId))
      throw new Conflict('그 컴퓨터의 Moida 앱을 새 버전으로 올려 주세요').because('old_app');
  }

  /**
   * 폴더가 원격에 얼마나 올라가 있는가 (platform HubRepos, O5c). 팀 사람이면 남의 컴퓨터도 묻지만 수만 준다:
   * 파일 이름은 앱이 보내지 않고, 앱은 주인이 파일 권한을 준 폴더만 본다
   */
  async shipOf(hubId: string, path: string, branch: string | null): Promise<RepoShip | null> {
    if (!this.links.takes(hubId)) return null;
    const live = await this.look(hubId, path, null, { ship: { branch } });
    if (!live?.ship) return null;
    const { remote, branch: at, pushed, ahead: commits } = live.ship;
    // 커밋하지 않은 파일은 지금 열어 둔 브랜치의 것이다
    return { remote, branch: at, pushed, commits, files: at === live.branch ? live.changed : 0 };
  }

  /** 폴더마다 그 저장소인가 (platform HubRepos, O5c). 내 컴퓨터만 */
  async sameRepo(actor: Actor, hubId: string, paths: readonly string[], repo: string) {
    await this.hubs.gateOf(actor, hubId);
    if (!this.links.takes(hubId)) return paths.map(() => false);
    const seen = await Promise.all(
      paths.map((path) => this.look(hubId, path, null, { repo, brief: true })),
    );
    return seen.map((s) => s?.same === true);
  }

  /** 폴더마다 사본을 만들 수 없는 까닭 (platform HubRepos, 5d-11장). 내 컴퓨터만 */
  async reasonsOf(actor: Actor, hubId: string, paths: readonly string[]) {
    await this.hubs.gateOf(actor, hubId);
    if (!this.links.takes(hubId)) return paths.map(() => null);
    return Promise.all(paths.map((path) => this.look(hubId, path, null, { brief: true })));
  }

  /** wish: 앱이 더 볼 것 (O5c). repo면 그 저장소인지만 빨리 보고, ship이면 원격에 올라간 만큼을 센다 */
  private look(
    hubId: string,
    path: string,
    base: string | null,
    wish: { repo?: string; brief?: boolean; ship?: { branch: string | null } } = {},
  ): Promise<RepoState | null> {
    const data = { path, base, ...wish };
    return this.links.ask<RepoState>(hubId, 'repo.look', data, WorkspaceQuery.LOOK_MS);
  }
}
