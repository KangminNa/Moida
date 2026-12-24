import { ChangeSignal, TableRepository } from '../../platform';
import { Hub } from '../computer/hub';
import { scripts } from '../hub.schema';
import type { ScriptRow } from '../hub.tables';
import { Script } from './script';

// hub.scripts ↔ Script. 사건(hub.script_events)은 스크립트와 함께 저장한다: 스크립트를 잠근 채 seq를 이어 붙인다
export class ScriptRepository extends TableRepository<ScriptRow, Script> {
  protected readonly table = scripts;
  protected readonly noun = '스크립트';

  protected toEntity(row: ScriptRow): Script {
    return Script.restore(row);
  }

  /** 같은 허브 · 같은 request_id의 스크립트 (같은 hub_run을 다시 보냈을 때) */
  async findRequest(hubId: string, requestId: string): Promise<Script | null> {
    return this.findOne({ hub_id: hubId, request_id: requestId });
  }

  /** 허브의 끝나지 않은 스크립트 (연결될 때 다시 보낸다) */
  async openOf(hubId: string): Promise<Script[]> {
    const rows = await this.sql<ScriptRow[]>`
      SELECT * FROM hub.scripts WHERE hub_id = ${hubId}
        AND status = ANY(${[...Script.OPEN]}::text[]) ORDER BY id`;
    return rows.map((r) => Script.restore(r));
  }

  /**
   * 그 일이 맡긴 끝나지 않은 스크립트를 잠근다 (일이 끝나거나 멈춰 함께 멈출 때). 답장을 지켜보는 일(V5b)의 로컬 스크립트는
   * 뺀다: 사람이 누른 답은 회차가 끝난 뒤에도 끝까지 나가고, 그 밖의 것은 앱이 스스로 멈춘다 (LocalScripts.left)
   */
  async lockOpenOfTask(spaceId: string, taskId: string): Promise<Script[]> {
    const rows = await this.sql<ScriptRow[]>`
      SELECT s.* FROM hub.scripts s
      WHERE s.space_id = ${spaceId} AND s.task_id = ${taskId}
        AND s.status = ANY(${[...Script.OPEN]}::text[])
        AND NOT (s.origin = 'local' AND EXISTS (
          SELECT 1 FROM hub.reply_watches w
          WHERE w.hub_id = s.hub_id AND w.task_id = s.task_id AND w.state <> 'stopped'))
      ORDER BY s.id FOR UPDATE OF s`;
    return rows.map((r) => Script.restore(r));
  }

  /** 그 뒤로 멈춘 스크립트 (앱에 멈춤을 다시 알린다). 최근 것부터 20개 */
  async stoppedSince(hubId: string, since: Date): Promise<string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM hub.scripts
      WHERE hub_id = ${hubId} AND status = 'stopped' AND ended_at > ${since}
      ORDER BY ended_at DESC LIMIT 20`;
    return rows.map((r) => r.id);
  }

  /** 허브에 쌓인 끝나지 않은 스크립트 수 (미리 보기 빼고). 많으면 맡기지 않는다 (busy) */
  async busyOf(hubId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.scripts WHERE hub_id = ${hubId} AND NOT dry_run
        AND status = ANY(${[...Script.OPEN]}::text[])`;
    return row?.n ?? 0;
  }

  /** 한 사람이 그 남의 허브에 쌓은 끝나지 않은 스크립트 수 (O5b) */
  async guestOf(hubId: string, personId: string | null): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.scripts WHERE hub_id = ${hubId} AND guest AND NOT dry_run
        AND asked_by IS NOT DISTINCT FROM ${personId}::uuid
        AND status = ANY(${[...Script.OPEN]}::text[])`;
    return row?.n ?? 0;
  }

  protected override async saveParts(script: Script): Promise<void> {
    for (const e of script.pullDrafts()) {
      await this.sql`
        INSERT INTO hub.script_events (script_id, seq, kind, data, at)
        SELECT ${script.id}, coalesce(max(seq), 0) + 1, ${e.kind}, ${this.sql.json(e.data as never)}, ${e.at}
        FROM hub.script_events WHERE script_id = ${script.id}`;
    }
    await ChangeSignal.send(this.sql, [new ChangeSignal(script.spaceId, Hub.SIGNAL, script.hubId)]);
  }
}
