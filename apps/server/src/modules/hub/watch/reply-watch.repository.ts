import { ChangeSignal, TableRepository } from '../../platform';
import { Hub } from '../computer/hub';
import { replyWatches } from '../hub.schema';
import type { ReplyWatchRow } from '../hub.tables';
import { ReplyWatch } from './reply-watch';

// hub.reply_watches ↔ ReplyWatch
export class ReplyWatchRepository extends TableRepository<ReplyWatchRow, ReplyWatch> {
  protected readonly table = replyWatches;
  protected readonly noun = '지켜보기';

  protected toEntity(row: ReplyWatchRow): ReplyWatch {
    return ReplyWatch.restore(row);
  }

  /** 이 컴퓨터에서 아직 끝나지 않은 것 */
  async liveOf(hubId: string): Promise<ReplyWatch[]> {
    const rows = await this.sql<ReplyWatchRow[]>`
      SELECT * FROM hub.reply_watches WHERE hub_id = ${hubId} AND state <> 'stopped'
      ORDER BY id FOR UPDATE`;
    return rows.map((r) => ReplyWatch.restore(r));
  }

  /** 앱은 아직 지켜본다고 아는데 여기서는 끝난 것 (꺼져 있는 동안 웹에서 멈췄다) */
  async stoppedAmong(hubId: string, ids: readonly string[]): Promise<string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM hub.reply_watches
      WHERE hub_id = ${hubId} AND state = 'stopped' AND id = ANY(${[...ids]})`;
    return rows.map((r) => r.id);
  }

  protected override async saveParts(watch: ReplyWatch): Promise<void> {
    await ChangeSignal.send(this.sql, [new ChangeSignal(watch.spaceId, Hub.SIGNAL, watch.hubId)]);
  }
}
