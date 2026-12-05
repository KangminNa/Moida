import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, Forbidden, JobRooms, NotFound } from '../../platform';
import { OutputBlobView } from '../output/output.view';
import type { OutputRow } from '../task.tables';

// 일의 작업장 자리 (작업장 W1b-3, docs/작업장.md 12.6): 에이전트의 작업 도구(room · room_put · room_comment)가
// 이 일이 어느 작업에 열리는지, 올릴 수 있는 결과물이 이 일의 것인지 여기에 묻는다. workshop이 가져온다 (task는 workshop을 모른다).
@Injectable()
export class TaskRoomQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly jobRooms: JobRooms,
  ) {
    super(db);
  }

  /**
   * 작업 토큰의 일이 가리키는 작업 (workshop.rooms의 id). 위로 올라가며 가장 가까운 `payload.room_id`,
   * 없으면 맨 위 일의 대화(`chats.room_id`). 회차 · 덧붙인 말의 답 · 검토 · 하위 작업이 모두 물려받는다. 없으면 null
   */
  async roomOf(actor: Actor): Promise<string | null> {
    return this.roomFor(actor.requireSpace(), TaskRoomQuery.taskOf(actor));
  }

  /**
   * 일을 빌려 줄 때 (작업장 W3a): 그 일이 가리키는 작업(roomOf와 같은 규칙)의 기억과 바뀐 것.
   * 읽기는 workshop이 platform JobRooms에 등록한 것 (task는 workshop을 모른다). 작업이 없으면 null
   */
  async forJob(actor: Actor, spaceId: string, taskId: string) {
    actor.assertCan(Actor.RUN);
    const roomId = await this.roomFor(spaceId, taskId);
    return roomId === null ? null : this.jobRooms.forJob(actor, spaceId, roomId);
  }

  private async roomFor(spaceId: string, taskId: string): Promise<string | null> {
    const [row] = await this.sql<{ room_id: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload, space_id, 0 AS step FROM task.tasks
         WHERE id = ${taskId} AND space_id = ${spaceId}
        UNION ALL
        SELECT t.id, t.parent_id, t.payload, t.space_id, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT coalesce(
        (SELECT payload->>'room_id' FROM up
          WHERE payload->>'room_id' ~ '^[0-9a-f-]{36}$' ORDER BY step LIMIT 1),
        (SELECT c.room_id::text FROM (SELECT payload, space_id FROM up ORDER BY step DESC LIMIT 1) root
           JOIN task.chats c ON c.space_id = root.space_id
            AND c.id::text = root.payload->'chat'->>'chatId' AND c.deleted_at IS NULL)
      ) AS room_id`;
    return row?.room_id ?? null;
  }

  /** 이 일이나 그 아래 일이 낸 결과물 하나의 파일 (room_put의 output_id). 휴지통에 있거나 남의 것이면 404 */
  async outputOf(actor: Actor, outputId: string): Promise<OutputBlobView> {
    const taskId = TaskRoomQuery.taskOf(actor);
    const [row] = await this.sql<OutputRow[]>`
      WITH RECURSIVE down AS (
        SELECT id, 0 AS step FROM task.tasks WHERE id = ${taskId} AND space_id = ${actor.requireSpace()}
        UNION ALL
        SELECT t.id, down.step + 1 FROM task.tasks t JOIN down ON t.parent_id = down.id
        WHERE down.step < 10
      )
      SELECT o.* FROM task.outputs o
       WHERE o.id = ${outputId} AND o.deleted_at IS NULL
         AND o.task_id IN (SELECT id FROM down)`;
    if (!row) throw new NotFound('이 일이 낸 결과물이 아니에요');
    return new OutputBlobView(row);
  }

  /** 작업 토큰만 묻는다 */
  private static taskOf(actor: Actor): string {
    const taskId = actor.runTask();
    if (actor.kind !== 'agent' || !taskId) throw new Forbidden(Actor.AGENT);
    return taskId;
  }
}
