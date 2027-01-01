import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  Database,
  Forbidden,
  type HubFolder,
  HubFolders,
  NotFound,
  TeamPeople,
} from '../../platform';
import { hubs } from '../hub.schema';
import type {
  GrantRow,
  HubRow,
  ScriptRow,
  ShareRequestRow,
  ShareRow,
  SiteRow,
} from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import { Script } from '../script/script';
import type { HubGateRows } from '../script/script-gate.policy';
import { Hub } from './hub';
import { HubListView, HubOtherView, type HubSite, HubView } from './hub.view';

// 허브 읽기 (H1 2026-12-17). 로그인한 사람은 공간의 허브를 보고, Moda(작업 토큰)도 목록은 팀의 것을 보되(O5b: 누구의 컴퓨터에 허락이 필요한지 알린다) 하나씩은 맡긴 사람의 것만, 허브 앱은 자기 허브만.
// (2026-12-26: 관리자가 아닌 사람과 그 Moda는 자기 것과 허락받은 것만 보고, 나머지는 이름과 주인만 안다)
// 일을 맡기거나 바꾸려면(gateOf · folders) 그 허브의 주인이어야 한다: 남의 컴퓨터는 관리자도 보기만 (O5a, docs/팀.md)
@Injectable()
export class HubQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly links: HubLinks,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  /** 공간의 허브들 (최근에 본 것부터). 보이지 않는 컴퓨터는 허락을 요청할 수 있게 이름과 주인만 */
  async list(actor: Actor): Promise<HubListView> {
    const person = actor.kind === 'owner' || actor.kind === 'member';
    if (!person) actor.assertCan(Actor.AGENT);
    const rows = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE space_id = ${actor.requireSpace()}
      ORDER BY last_seen_at DESC NULLS LAST, id DESC`;
    const shared = await this.sharedWith(actor, rows);
    const seen = (r: HubRow) => HubQuery.whole(actor, r) || shared.has(r.id);
    const hidden = rows.filter((r) => !seen(r));
    const [hubs, asks, names] = await Promise.all([
      this.viewsOf(actor, rows.filter(seen)),
      this.openAsks(hidden.map((r) => r.id)),
      this.people.of(actor),
    ]);
    const others = hidden.map((r) => {
      const mine = asks.filter((a) => a.hub_id === r.id && a.person_id === actor.ownerId);
      return new HubOtherView(r, mine, names);
    });
    return new HubListView(hubs, others);
  }

  /** 허브 하나. 허브 앱 · Moda는 자기 것만, 관리자가 아닌 사람은 허락받은 것도 (없으면 403 not_shared) */
  async one(actor: Actor, hubId: string): Promise<HubView> {
    const row = await this.rowOf(actor, hubId);
    if (!HubQuery.whole(actor, row) && !(await this.sharedWith(actor, [row])).has(row.id))
      throw new Forbidden(Actor.WRITE, '허락받지 않은 다른 사람의 컴퓨터예요').because(
        'not_shared',
      );
    const [view] = await this.viewsOf(actor, [row]);
    return view as HubView;
  }

  /** 허브 앱 기기의 자기 허브 id (T7: 앱에서 연 대화의 대상 컴퓨터). 아직 hello 전이면 null */
  async ownId(actor: Actor): Promise<string | null> {
    const deviceId = Hub.deviceOf(actor);
    const [row] = await this.sql<Pick<HubRow, 'id'>[]>`
      SELECT id FROM hub.hubs WHERE space_id = ${actor.requireSpace()} AND device_id = ${deviceId}`;
    return row?.id ?? null;
  }

  /** 그 기기의 앱이 도는 컴퓨터 (O5c). 앱의 기기가 아니면 null */
  async ofDevice(spaceId: string, deviceId: string): Promise<string | null> {
    const [row] = await this.sql<Pick<HubRow, 'id'>[]>`
      SELECT id FROM hub.hubs WHERE space_id = ${spaceId} AND device_id = ${deviceId}`;
    return row?.id ?? null;
  }

  /**
   * 그 컴퓨터의 앱이 나눈 일의 사본을 만들고 합칠 줄 아는가 (O4a): 마지막으로 붙었을 때 알린 것이라 꺼져 있어도, 이벤트를
   * 처리하는 에이전트 프로세스에서도 답한다. 아직 알리지 않았으면 null
   */
  async canSplit(hubId: string): Promise<boolean | null> {
    const [row] = await this.sql<Pick<HubRow, 'parts'>[]>`
      SELECT parts FROM hub.hubs WHERE id = ${hubId}`;
    return row?.parts ?? null;
  }

  /** 관리자의 컴퓨터인가 (스케줄, 8r장) */
  owned(spaceId: string, hubId: string): Promise<boolean> {
    return this.exists(hubs, { id: hubId, space_id: spaceId, owner_id: null });
  }

  /** 맡기기 전에 볼 허브와 살아 있는 권한 (ScriptService). 준비된 사본(O2)은 원본의 파일 · 셸 권한을 그대로 갖는다 */
  async gateOf(actor: Actor, hubId: string): Promise<HubGateRows> {
    const hub = await this.mine(actor, hubId);
    const grants = await this.liveGrants([hub.id]);
    const copies = await this.sql<{ source: string; path: string }[]>`
      SELECT source, path FROM hub.workspaces WHERE hub_id = ${hub.id} AND state = 'ready'`;
    const derived = copies.flatMap(({ source, path }) =>
      grants
        .filter((g) => g.hand === 'files' || g.hand === 'shell')
        .filter((g) => g.target !== '' && HubFolders.covers(g.target, source))
        .map((g) => ({ ...g, target: path })),
    );
    return { hub, grants: [...grants, ...derived], shares: null };
  }

  /** 스크립트를 맡기기 전에 볼 것 (O5b): 내 컴퓨터면 gateOf 그대로, 남의 컴퓨터면 나에게 온 허락과 함께. 허락이 없으면 403 not_shared */
  async runGate(actor: Actor, hubId: string): Promise<HubGateRows> {
    const [hub] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE id = ${hubId} AND space_id = ${actor.requireSpace()}`;
    if (!hub || hub.owner_id === actor.ownerId) return this.gateOf(actor, hubId);
    actor.assertCan(Actor.AGENT);
    const shares = (await this.liveShares([hub.id])).filter((s) => s.person_id === actor.ownerId);
    if (shares.length === 0)
      throw new Forbidden(
        Actor.AGENT,
        '허락받지 않은 다른 사람의 컴퓨터예요. 사람이 웹의 컴퓨터 화면에서 요청해야 해요',
      ).because('not_shared');
    return { hub, grants: await this.liveGrants([hub.id]), shares };
  }

  /** 그 허브의 살아 있는 파일 권한 (L1 작업 폴더, platform HubFolders). 그 컴퓨터에서 끈 것은 뺀다 */
  async folders(actor: Actor, hubId: string): Promise<HubFolder[]> {
    const hub = await this.mine(actor, hubId);
    const grants = await this.liveGrants([hub.id]);
    return grants
      .filter((g) => g.hand === 'files' && g.local_off_at === null)
      .map((g) => ({ path: g.target, mode: g.mode }));
  }

  /** 요청자의 허브. 다른 사람의 것이면 403 not_mine */
  private async mine(actor: Actor, hubId: string): Promise<HubRow> {
    const row = await this.rowOf(actor, hubId);
    if (actor.kind === 'owner' || actor.kind === 'member') actor.assertOwns(row.owner_id);
    return row;
  }

  private async rowOf(actor: Actor, hubId: string): Promise<HubRow> {
    const [row] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE id = ${hubId} AND space_id = ${actor.requireSpace()}`;
    if (!row) throw new NotFound('허브를 찾을 수 없어요');
    const ownHub = actor.kind === 'device' && actor.can(Actor.HUB) && row.device_id === actor.id;
    if (ownHub || actor.kind === 'owner' || actor.kind === 'member') return row;
    actor.assertCan(Actor.AGENT);
    if (row.owner_id !== actor.ownerId)
      throw new Forbidden(Actor.AGENT, '다른 사람의 컴퓨터예요').because('not_mine');
    return row;
  }

  /** 다 보는가: 자기 컴퓨터이거나, 관리자(와 그 Moda) */
  private static whole(actor: Actor, row: Pick<HubRow, 'owner_id'>): boolean {
    return actor.ownerId === null || row.owner_id === actor.ownerId;
  }

  /** 나에게 살아 있는 허락이 온 허브들 */
  private async sharedWith(actor: Actor, rows: readonly HubRow[]): Promise<ReadonlySet<string>> {
    const theirs = rows.filter((r) => !HubQuery.whole(actor, r)).map((r) => r.id);
    const shares = await this.liveShares(theirs);
    return new Set(shares.filter((s) => s.person_id === actor.ownerId).map((s) => s.hub_id));
  }

  /** 켜진 권한: 그 컴퓨터에서 허용한 것만 (끈 것은 local_off_at으로 가른다) */
  private async liveGrants(hubIds: readonly string[]): Promise<GrantRow[]> {
    return (await this.givenGrants(hubIds)).filter((g) => g.confirmed_at !== null);
  }

  /** 거두지 않은 권한. 그 컴퓨터의 답을 기다리는 것도 */
  private givenGrants(hubIds: readonly string[]): Promise<GrantRow[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<GrantRow[]>`
      SELECT * FROM hub.grants WHERE hub_id = ANY(${[...hubIds]}::uuid[]) AND revoked_at IS NULL
      ORDER BY hand, target, id`;
  }

  /** 사람이 더한 사이트와, 그 사이트에서 배운 읽기 API의 이름 · 새것을 확인하는 사이 (docs/MCP.md 13장) */
  private sitesOf(hubIds: readonly string[]): Promise<(SiteRow & HubSite)[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<(SiteRow & HubSite)[]>`
      SELECT s.*,
        ARRAY(SELECT a.name FROM hub.site_apis a
          WHERE a.hub_id = s.hub_id AND a.site = s.site AND a.removed_at IS NULL
          ORDER BY a.name) AS reads,
        (SELECT min(f.every_minutes) FROM hub.site_flows f
          WHERE f.hub_id = s.hub_id AND f.site = s.site AND f.is_on AND f.removed_at IS NULL
        ) AS watch_minutes
      FROM hub.sites s WHERE s.hub_id = ANY(${[...hubIds]}::uuid[]) AND s.removed_at IS NULL
      ORDER BY s.id`;
  }

  /** 거두지 않았고 기한이 남은 허락 (O5b) */
  private liveShares(hubIds: readonly string[]): Promise<ShareRow[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<ShareRow[]>`
      SELECT * FROM hub.shares WHERE hub_id = ANY(${[...hubIds]}::uuid[]) AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())
      ORDER BY person_id NULLS FIRST, hand, target, id`;
  }

  /** 주인의 답을 기다리는 허락 요청 (O5b) */
  private openAsks(hubIds: readonly string[]): Promise<ShareRequestRow[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<ShareRequestRow[]>`
      SELECT * FROM hub.share_requests
      WHERE hub_id = ANY(${[...hubIds]}::uuid[]) AND status = 'asked' ORDER BY id`;
  }

  /** 허브마다 끝나지 않은 가장 최근 스크립트. 허락받은 컴퓨터에서는 내가 시킨 것부터 */
  private nowOf(actor: Actor, hubIds: readonly string[]): Promise<ScriptRow[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<ScriptRow[]>`
      SELECT DISTINCT ON (s.hub_id) s.* FROM hub.scripts s JOIN hub.hubs h ON h.id = s.hub_id
      WHERE s.hub_id = ANY(${[...hubIds]}::uuid[]) AND s.status = ANY(${[...Script.OPEN]}::text[])
      ORDER BY s.hub_id, (s.guest AND s.asked_by = ${actor.ownerId}::uuid
        AND h.owner_id IS DISTINCT FROM ${actor.ownerId}::uuid) IS TRUE DESC, s.id DESC`;
  }

  private async viewsOf(actor: Actor, rows: readonly HubRow[]): Promise<HubView[]> {
    const ids = rows.map((r) => r.id);
    const [grants, sites, shares, asks, now, names] = await Promise.all([
      this.givenGrants(ids),
      this.sitesOf(ids),
      this.liveShares(ids),
      this.openAsks(ids),
      this.nowOf(actor, ids),
      this.people.of(actor),
    ]);
    // Moda와 허락받은 사람에게는 남의 컴퓨터가 다른 사람에게 준 허락을 보이지 않는다
    const seen = (row: HubRow, s: Pick<ShareRow, 'hub_id' | 'person_id'>) =>
      s.hub_id === row.id &&
      (row.owner_id === actor.ownerId ||
        s.person_id === actor.ownerId ||
        (actor.kind !== 'agent' && HubQuery.whole(actor, row)));
    return rows.map(
      (row) =>
        new HubView(
          row,
          grants.filter((g) => g.hub_id === row.id),
          sites.filter((s) => s.hub_id === row.id),
          shares.filter((s) => seen(row, s)),
          asks.filter((a) => seen(row, a)),
          actor.ownerId,
          names,
          this.links.online(row.id),
          now.find((s) => s.hub_id === row.id) ?? null,
          this.links.inUse(row.id),
          HubQuery.whole(actor, row),
        ),
    );
  }
}
