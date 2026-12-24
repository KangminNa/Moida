import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { type ReplyWatchLine, ReplyWatchListView, ReplyWatchView } from './reply-watch.view';

// 답장 지켜보기 읽기 (V5b 2026-12-24, docs/허브.md 5z-3장). 세션이 팀에 열려 있어 그 세션의 것도 팀 사람이 본다
@Injectable()
export class ReplyWatchQuery extends BaseQuery {
  /** 끝난 것을 세션에 보이는 동안 */
  private static readonly ENDED_MS = 3_600_000;

  /** 한 세션의 지켜보기: 지금 것과 방금 끝난 것 */
  async ofChat(actor: Actor, chatId: string): Promise<ReplyWatchListView> {
    actor.assertPerson();
    const since = new Date(Date.now() - ReplyWatchQuery.ENDED_MS);
    const rows = await this.sql<ReplyWatchLine[]>`
      SELECT w.*, h.name AS hub_name, h.owner_id AS hub_owner_id
      FROM hub.reply_watches w JOIN hub.hubs h ON h.id = w.hub_id
      WHERE w.chat_id = ${chatId} AND w.space_id = ${actor.requireSpace()}
        AND (w.state <> 'stopped' OR w.updated_at > ${since})
      ORDER BY w.id LIMIT 20`;
    return new ReplyWatchListView(rows.map((r) => new ReplyWatchView(r, actor.ownerId)));
  }

  async one(actor: Actor, id: string): Promise<ReplyWatchView> {
    const [row] = await this.sql<ReplyWatchLine[]>`
      SELECT w.*, h.name AS hub_name, h.owner_id AS hub_owner_id
      FROM hub.reply_watches w JOIN hub.hubs h ON h.id = w.hub_id
      WHERE w.id = ${id} AND w.space_id = ${actor.requireSpace()}`;
    if (!row) throw new NotFound('없는 지켜보기예요');
    return new ReplyWatchView(row, actor.ownerId);
  }

  /** 사람이 앱에서 누른 답의 기록인가: 그 컴퓨터의 지켜보기이고 지금 그 일이 맡은 것. 막 끝난 것까지 */
  async answers(hubId: string, watchId: string, taskId: string): Promise<boolean> {
    const since = new Date(Date.now() - ReplyWatchQuery.ENDED_MS);
    const [row] = await this.sql`
      SELECT 1 FROM hub.reply_watches
      WHERE id = ${watchId} AND hub_id = ${hubId} AND task_id = ${taskId}
        AND (state <> 'stopped' OR updated_at > ${since})`;
    return row !== undefined;
  }
}
