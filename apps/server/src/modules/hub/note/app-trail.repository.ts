import { ChangeSignal, TableRepository } from '../../platform';
import { appNoteQueue } from '../hub.schema';
import type { AppNoteQueueRow } from '../hub.tables';
import { AppNoteRepository } from './app-note.repository';
import type { AppPlace } from './app-place.policy';
import { AppTrail } from './app-trail';

// hub.app_note_queue ↔ AppTrail. 큐는 공간마다 하나씩 돈다 (working이 있으면 다음 것을 꺼내지 않는다)
export class AppTrailRepository extends TableRepository<AppNoteQueueRow, AppTrail> {
  protected readonly table = appNoteQueue;
  protected readonly noun = '사용법 정리';

  protected toEntity(row: AppNoteQueueRow): AppTrail {
    return AppTrail.restore(row);
  }

  async hasScript(scriptId: string): Promise<boolean> {
    return (await this.findOne({ script_id: scriptId })) !== null;
  }

  /** 그 일이 받은 목표의 전체 글 (hub.scripts). 앱 안의 일은 기록이 늦을 수 있어 없으면 빈 글자 */
  async goalOf(scriptId: string): Promise<string> {
    const [row] = await this.sql<{ goal: string }[]>`
      SELECT coalesce(script #>> '{steps,0,args,goal}', goal) AS goal
      FROM hub.scripts WHERE id = ${scriptId}`;
    return row?.goal ?? '';
  }

  /** since 뒤에 이 자리에서 큐에 세운 new의 수 */
  async newSince(spaceId: string, place: AppPlace, since: Date): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.app_note_queue
      WHERE space_id = ${spaceId} AND os = ${place.os} AND app = ${place.app}
        AND site = ${place.site} AND kind = 'new' AND created_at >= ${since}`;
    return row?.n ?? 0;
  }

  async stale(spaceId: string, before: Date): Promise<AppTrail[]> {
    const rows = await this.sql<AppNoteQueueRow[]>`
      SELECT * FROM hub.app_note_queue
      WHERE space_id = ${spaceId} AND state = 'working' AND taken_at < ${before}
      ORDER BY id FOR UPDATE`;
    return rows.map((r) => this.toEntity(r));
  }

  /** 다음에 꺼낼 것: 막혔다가 해낸 일 → 자꾸 실패한 사용법 → 처음 해낸 일 */
  async next(spaceId: string): Promise<AppTrail | null> {
    const [row] = await this.sql<AppNoteQueueRow[]>`
      SELECT * FROM hub.app_note_queue q
      WHERE q.space_id = ${spaceId} AND q.state = 'queued'
        AND NOT EXISTS (SELECT 1 FROM hub.app_note_queue w
          WHERE w.space_id = ${spaceId} AND w.state = 'working')
      ORDER BY array_position(ARRAY['recovered', 'broken', 'new'], q.kind), q.id
      LIMIT 1 FOR UPDATE SKIP LOCKED`;
    return row ? this.toEntity(row) : null;
  }

  protected override async saveParts(item: AppTrail): Promise<void> {
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(item.spaceId, AppNoteRepository.SIGNAL, item.id),
    ]);
  }
}
