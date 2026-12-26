import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, NotFound, RuleViolation } from '../../platform';
import type { HubRow, ScriptEventRow } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import type { ScriptIdInput, ScriptListInput } from './script.input';
import { ScriptDetailView, type ScriptLine, ScriptListView, ScriptView } from './script.view';
import { ScriptSteps } from './script-steps.policy';

// 스크립트 읽기 (H1 2026-12-17). 관리자는 공간의 것을, 다른 사람은 자기 컴퓨터의 것과 자기가 시킨 것만 보고(2026-12-26), Moda(작업 토큰)는 맡긴 사람이 시킨 것만: 자기 컴퓨터의 것(O5a)과
// 허락받은 남의 컴퓨터에 시킨 것(O5b). 끝 결과 본문은 서버 메모리에서 (10분)
@Injectable()
export class ScriptQuery extends BaseQuery {
  private static readonly LIST_MAX = 50;

  constructor(
    db: Database,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  /** 스크립트 하나. waitMs가 있고 아직 돌면 물음 · 끝까지 기다린다 (hub_status) */
  async one(actor: Actor, scriptId: string, waitMs = 0): Promise<ScriptView> {
    let row = await this.rowOf(actor, scriptId);
    if (waitMs > 0 && (row.status === 'sent' || row.status === 'running')) {
      await this.links.wait(scriptId, waitMs);
      row = await this.rowOf(actor, scriptId);
    }
    return this.viewOf(row);
  }

  /** hub_status: 스크립트 하나, wait_seconds까지 기다린다 */
  status(actor: Actor, req: ScriptIdInput): Promise<ScriptView> {
    return this.one(actor, req.scriptId, req.waitSeconds * 1000);
  }

  /** 스크립트 하나와 계획 · 사건 (관리자 화면) */
  async detail(actor: Actor, req: ScriptIdInput): Promise<ScriptDetailView> {
    actor.assertPerson();
    const row = await this.rowOf(actor, req.scriptId);
    const events = await this.sql<ScriptEventRow[]>`
      SELECT * FROM hub.script_events WHERE script_id = ${row.id} ORDER BY seq`;
    return new ScriptDetailView(this.viewOf(row), events, new ScriptSteps(row, events));
  }

  /** 허브의 최근 스크립트 */
  async recent(actor: Actor, req: ScriptListInput): Promise<ScriptListView> {
    actor.assertPerson();
    const rows = await this.sql<ScriptLine[]>`
      SELECT s.*, ${this.did()} FROM hub.scripts s JOIN hub.hubs h ON h.id = s.hub_id
      WHERE s.space_id = ${actor.requireSpace()} AND s.hub_id = ${req.hubId} AND ${this.seen(actor)}
      ORDER BY s.id DESC LIMIT ${ScriptQuery.LIST_MAX}`;
    return new ScriptListView(rows.map((r) => this.viewOf(r)));
  }

  /** 명령의 새 판이 근거로 삼을 스크립트 (T8): 끝까지 해냈고(done) 미리 보기가 아닌 것만 */
  async doneOf(actor: Actor, scriptId: string): Promise<ScriptLine> {
    const row = await this.rowOf(actor, scriptId);
    if (row.status !== 'done' || row.dry_run)
      throw new RuleViolation('끝까지 해낸 스크립트만 명령의 근거가 돼요').because('not_done');
    return row;
  }

  /** 답하거나 멈춰도 되는가: 자기 컴퓨터의 스크립트(O5a)나 자기가 시킨 것(O5b)만 */
  async assertMine(actor: Actor, scriptId: string): Promise<void> {
    const row = await this.rowOf(actor, scriptId);
    if (row.guest && row.asked_by === actor.ownerId) return;
    if (!actor.can(Actor.AGENT) || actor.kind === 'owner') actor.assertOwns(row.owner_id);
  }

  private async rowOf(
    actor: Actor,
    scriptId: string,
  ): Promise<ScriptLine & Pick<HubRow, 'owner_id'>> {
    if (!ScriptQuery.person(actor)) actor.assertCan(Actor.AGENT);
    const [row] = await this.sql<(ScriptLine & Pick<HubRow, 'owner_id'>)[]>`
      SELECT s.*, h.owner_id, ${this.did()} FROM hub.scripts s JOIN hub.hubs h ON h.id = s.hub_id
      WHERE s.id = ${scriptId} AND s.space_id = ${actor.requireSpace()}
        AND ${this.seen(actor)}`;
    if (!row) throw new NotFound('스크립트를 찾을 수 없어요');
    return row;
  }

  private static person(actor: Actor): boolean {
    return actor.kind === 'owner' || actor.kind === 'member';
  }

  /** 보이는 스크립트(s, 그 허브 h): 내가 시킨 것. 사람이면 자기 컴퓨터의 것도, 관리자면 모두 */
  private seen(actor: Actor) {
    const me = actor.ownerId;
    const person = ScriptQuery.person(actor);
    return this.sql`(${person && me === null}
      OR (${person} AND h.owner_id IS NOT DISTINCT FROM ${me}::uuid)
      OR CASE WHEN s.guest THEN s.asked_by ELSE h.owner_id END IS NOT DISTINCT FROM ${me}::uuid)`;
  }

  /** 화면을 보며 한 일의 결과는 끝 사건에 있다 (D1c-1) */
  private did() {
    return this.sql`(SELECT e.data -> 'did' FROM hub.script_events e
      WHERE e.script_id = s.id AND e.kind = 'script.end' LIMIT 1) AS did`;
  }

  private viewOf(row: ScriptLine): ScriptView {
    return new ScriptView(row, this.links.resultOf(row.id, Date.now()));
  }
}
