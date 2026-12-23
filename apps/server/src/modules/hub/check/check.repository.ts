import { ChangeSignal, TableRepository } from '../../platform';
import { checks } from '../hub.schema';
import type { CheckRow } from '../hub.tables';
import { Check } from './check';

/** 테스트를 돌릴 사본에서 보는 칸 */
export interface CheckPlace {
  readonly id: string;
  readonly hub_id: string;
}

// hub.checks ↔ Check
export class CheckRepository extends TableRepository<CheckRow, Check> {
  protected readonly table = checks;
  protected readonly noun = '테스트';

  protected toEntity(row: CheckRow): Check {
    return Check.restore(row);
  }

  /** 같은 세션의 테스트를 고치는 일을 차례로 (시작 · 멈춤 · 보고가 겹칠 때) */
  async lockSession(parentId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`hub.check:${parentId}`}, 0))`;
  }

  /** 세션의 사본 (후보의 사본이면 그 위, 세션의 사본이면 자신) */
  async sessionOf(spaceId: string, checkId: string): Promise<string | null> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT coalesce(w.parent_id, w.id) AS id
      FROM hub.checks c JOIN hub.workspaces w ON w.id = c.workspace_id
      WHERE c.space_id = ${spaceId} AND c.id = ${checkId}`;
    return row?.id ?? null;
  }

  /** 세션의 사본에서 갈라진, 준비된 사본들 */
  places(spaceId: string, parentId: string, ids: readonly string[]): Promise<CheckPlace[]> {
    return this.sql<CheckPlace[]>`
      SELECT id, hub_id FROM hub.workspaces
      WHERE space_id = ${spaceId} AND parent_id = ${parentId} AND id = ANY(${[...ids]}) AND state = 'ready'
      ORDER BY id`;
  }

  async hasBatch(batchId: string): Promise<boolean> {
    return (await this.findOne({ batch_id: batchId })) !== null;
  }

  batch(batchId: string): Promise<Check[]> {
    return this.find({ batch_id: batchId }, { order: ['id'] });
  }

  /** 세션의 사본과 거기서 갈라진 사본에서 끝나지 않은 것 */
  async openIn(spaceId: string, parentId: string): Promise<Check[]> {
    const rows = await this.sql<CheckRow[]>`
      SELECT c.* FROM hub.checks c JOIN hub.workspaces w ON w.id = c.workspace_id
      WHERE c.space_id = ${spaceId} AND (w.id = ${parentId} OR w.parent_id = ${parentId})
        AND c.state = ANY(${[...Check.OPEN]})
      ORDER BY c.id FOR UPDATE OF c`;
    return rows.map((r) => Check.restore(r));
  }

  /** 앱이 다시 붙으면 다시 보낼 것 */
  async waiting(hubId: string): Promise<Check[]> {
    const rows = await this.sql<CheckRow[]>`
      SELECT * FROM hub.checks WHERE hub_id = ${hubId} AND state = ANY(${[...Check.OPEN]})
      ORDER BY id FOR UPDATE`;
    return rows.map((r) => Check.restore(r));
  }

  /** 요즘 멈춘 것 (앱이 멈추라는 말을 듣지 못했을 수 있다) */
  async stoppedSince(hubId: string, since: Date): Promise<Check[]> {
    const rows = await this.sql<CheckRow[]>`
      SELECT * FROM hub.checks WHERE hub_id = ${hubId} AND state = 'stopped' AND updated_at > ${since}
      ORDER BY updated_at DESC LIMIT 20`;
    return rows.map((r) => Check.restore(r));
  }

  protected override async saveParts(check: Check): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(check.spaceId, 'hub.check', check.hubId)]);
  }
}
