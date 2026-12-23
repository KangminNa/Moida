import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, NotFound, RuleViolation } from '../../platform';
import type { HubRow, ScriptEventRow, ScriptRow } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import type { ScriptIdInput, ScriptListInput } from './script.input';
import { ScriptDetailView, ScriptListView, ScriptView } from './script.view';
import { ScriptSteps } from './script-steps.policy';

// 스크립트 읽기 (H1 2026-12-17). 로그인한 사람은 공간의 것을 보고, Moda(작업 토큰)는 맡긴 사람이 시킨 것만: 자기 컴퓨터의 것(O5a)과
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
    return new ScriptDetailView(this.viewOf(row), row, events, new ScriptSteps(row, events));
  }

  /** 허브의 최근 스크립트 */
  async recent(actor: Actor, req: ScriptListInput): Promise<ScriptListView> {
    actor.assertPerson();
    const rows = await this.sql<ScriptRow[]>`
      SELECT * FROM hub.scripts WHERE space_id = ${actor.requireSpace()} AND hub_id = ${req.hubId}
      ORDER BY id DESC LIMIT ${ScriptQuery.LIST_MAX}`;
    return new ScriptListView(rows.map((r) => this.viewOf(r)));
  }

  /** 명령의 새 판이 근거로 삼을 스크립트 (T8): 끝까지 해냈고(done) 미리 보기가 아닌 것만 */
  async doneOf(actor: Actor, scriptId: string): Promise<ScriptRow> {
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
  ): Promise<ScriptRow & Pick<HubRow, 'owner_id'>> {
    const person = actor.kind === 'owner' || actor.kind === 'member';
    if (!person) actor.assertCan(Actor.AGENT);
    const [row] = await this.sql<(ScriptRow & Pick<HubRow, 'owner_id'>)[]>`
      SELECT s.*, h.owner_id FROM hub.scripts s JOIN hub.hubs h ON h.id = s.hub_id
      WHERE s.id = ${scriptId} AND s.space_id = ${actor.requireSpace()}
        AND (${person} OR CASE WHEN s.guest THEN s.asked_by ELSE h.owner_id END
          IS NOT DISTINCT FROM ${actor.ownerId}::uuid)`;
    if (!row) throw new NotFound('스크립트를 찾을 수 없어요');
    return row;
  }

  private viewOf(row: ScriptRow): ScriptView {
    return new ScriptView(row, this.links.resultOf(row.id, Date.now()));
  }
}
