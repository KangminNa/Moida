import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  Database,
  Forbidden,
  type HubFolder,
  HubFolders,
  NotFound,
} from '../../platform';
import type { GrantRow, HubRow, ScriptRow } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import { Script } from '../script/script';
import type { HubGateRows } from '../script/script-gate.policy';
import { Hub } from './hub';
import { HubListView, HubView } from './hub.view';

// 허브 읽기 (H1 2026-12-17). 로그인한 사람은 공간의 허브를 보고, Moda(작업 토큰)는 맡긴 사람의 허브만, 허브 앱은 자기 허브만.
// 일을 맡기거나 바꾸려면(gateOf · folders) 그 허브의 주인이어야 한다: 남의 컴퓨터는 관리자도 보기만 (O5a, docs/팀.md)
@Injectable()
export class HubQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  /** 공간의 허브들 (최근에 본 것부터) */
  async list(actor: Actor): Promise<HubListView> {
    const person = actor.kind === 'owner' || actor.kind === 'member';
    if (!person) actor.assertCan(Actor.AGENT);
    const rows = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE space_id = ${actor.requireSpace()}
        AND (${person} OR owner_id IS NOT DISTINCT FROM ${actor.ownerId}::uuid)
      ORDER BY last_seen_at DESC NULLS LAST, id DESC`;
    const ids = rows.map((r) => r.id);
    const [grants, now] = await Promise.all([this.liveGrants(ids), this.nowOf(ids)]);
    return new HubListView(rows.map((r) => this.viewOf(r, grants, now)));
  }

  /** 허브 하나. 허브 앱 · Moda는 자기 것만 */
  async one(actor: Actor, hubId: string): Promise<HubView> {
    const row = await this.rowOf(actor, hubId);
    const [grants, now] = await Promise.all([this.liveGrants([row.id]), this.nowOf([row.id])]);
    return this.viewOf(row, grants, now);
  }

  /** 허브 앱 기기의 자기 허브 id (T7: 앱에서 연 대화의 대상 컴퓨터). 아직 hello 전이면 null */
  async ownId(actor: Actor): Promise<string | null> {
    const deviceId = Hub.deviceOf(actor);
    const [row] = await this.sql<Pick<HubRow, 'id'>[]>`
      SELECT id FROM hub.hubs WHERE space_id = ${actor.requireSpace()} AND device_id = ${deviceId}`;
    return row?.id ?? null;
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
    return { hub, grants: [...grants, ...derived] };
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

  private liveGrants(hubIds: readonly string[]): Promise<GrantRow[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<GrantRow[]>`
      SELECT * FROM hub.grants WHERE hub_id = ANY(${[...hubIds]}::uuid[]) AND revoked_at IS NULL
      ORDER BY hand, target, id`;
  }

  /** 허브마다 끝나지 않은 가장 최근 스크립트 */
  private nowOf(hubIds: readonly string[]): Promise<ScriptRow[]> {
    if (hubIds.length === 0) return Promise.resolve([]);
    return this.sql<ScriptRow[]>`
      SELECT DISTINCT ON (hub_id) * FROM hub.scripts
      WHERE hub_id = ANY(${[...hubIds]}::uuid[]) AND status = ANY(${[...Script.OPEN]}::text[])
      ORDER BY hub_id, id DESC`;
  }

  private viewOf(row: HubRow, grants: readonly GrantRow[], now: readonly ScriptRow[]): HubView {
    return new HubView(
      row,
      grants.filter((g) => g.hub_id === row.id),
      this.links.online(row.id),
      now.find((s) => s.hub_id === row.id) ?? null,
      this.links.inUse(row.id),
    );
  }
}
