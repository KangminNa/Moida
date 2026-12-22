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

  /** since 뒤에 이 자리의 new를 이미 큐에 세웠는가 */
  async triedNew(spaceId: string, place: AppPlace, since: Date): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM hub.app_note_queue
      WHERE space_id = ${spaceId} AND os = ${place.os} AND app = ${place.app}
        AND site = ${place.site} AND kind = 'new' AND created_at >= ${since} LIMIT 1`;
    return rows.length > 0;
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
