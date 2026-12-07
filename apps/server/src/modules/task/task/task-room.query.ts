import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  Database,
  Forbidden,
  JobRooms,
  NotFound,
  RuleViolation,
} from '../../platform';
import { RoomTalk } from '../chat/room-talk';
import { OutputBlobView } from '../output/output.view';
import type { OutputRow } from '../task.tables';
import { RoomScope } from './room-scope.policy';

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
   * 없으면 맨 위 일의 대화(`chats.room_id`). 회차 · 덧붙인 말의 답 · 검토 · 하위 작업이 모두 물려받는다. 없으면 null.
   * 맨 위 대화가 작업장 범위(room_only, W3b)면 늘 그 대화의 작업 (payload로 다른 작업을 가리키지 못한다)
   */
  async roomOf(actor: Actor): Promise<string | null> {
    return (await this.placeFor(actor.requireSpace(), TaskRoomQuery.taskOf(actor))).roomId;
  }

  /** 그 일의 작업이 브라우저 작업이면 그 사이트 (C: 대상 없이 맡긴 browse 일을 채운다). 없으면 null */
  async siteOf(actor: Actor): Promise<string | null> {
    const roomId = await this.roomOf(actor);
    if (roomId === null) return null;
    const room = await this.jobRooms.liveRoom(this.sql, actor.requireSpace(), roomId);
    return room?.siteId ?? null;
  }

  /** delegate_task가 고른 작업들 (G3): 이 공간의 보관하지 않은 작업. 작업장 범위의 일(W3b)은 다른 작업을 고르지 못한다 */
  async assertRooms(actor: Actor, roomIds: readonly string[]): Promise<void> {
    if (roomIds.length === 0) return;
    const spaceId = actor.requireSpace();
    const { roomId, roomOnly } = await this.placeFor(spaceId, TaskRoomQuery.taskOf(actor));
    for (const id of roomIds) {
      if (roomOnly && id !== roomId)
        throw new RuleViolation('작업장 범위의 일은 그 작업에서만 맡겨요').because(
          'room_only_room',
        );
      if (!(await this.jobRooms.liveRoom(this.sql, spaceId, id)))
        throw new NotFound(`없거나 보관한 작업이에요: ${id}`);
    }
  }

  /**
   * 시안 고르기의 Penpot 시안 (G3, 2026-12-06): 그 공간의 보관하지 않은 작업의 그림 버전들을 보낸 순서대로.
   * 하나라도 없거나 그림이 아니면 404 (에이전트가 고칠 수 있게 id를 적는다). workshop이 JobRooms에 등록한 읽기
   */
  async draftVersions(actor: Actor, ids: readonly string[]) {
    actor.assertCan(Actor.AGENT);
    if (ids.length === 0) return [];
    const found = await this.jobRooms.draftVersions(this.sql, actor.requireSpace(), ids);
    return found.map((v, i) => {
      if (v === null) throw new NotFound(`없거나 그림이 아닌 작업의 버전이에요: ${ids[i]}`);
      return v;
    });
  }

  /** 대화의 "이 파일" 참조 (콘솔 U4c): 이 공간의 보관하지 않은 디자인 작업의 Penpot 결과물. 없는 것은 빠진다 */
  async designItems(actor: Actor, ids: readonly string[]) {
    actor.assertOwner();
    if (ids.length === 0) return [];
    const found = await this.jobRooms.designItems(this.sql, actor.requireSpace(), ids);
    return found.filter((d) => d !== null);
  }

  /**
   * 일을 빌려 줄 때 (작업장 W3a · W3b): 그 일이 가리키는 작업(roomOf와 같은 규칙)의 기억과 바뀐 것, 작업장 범위의 일인가.
   * 읽기는 workshop이 platform JobRooms에 등록한 것 (task는 workshop을 모른다). 작업이 없으면 room은 null
   */
  async forJob(actor: Actor, spaceId: string, taskId: string) {
    actor.assertCan(Actor.RUN);
    const { roomId, roomOnly } = await this.placeFor(spaceId, taskId);
    const room = roomId === null ? null : await this.jobRooms.forJob(actor, spaceId, roomId);
    return { room, roomOnly };
  }

  /**
   * 작업장 범위의 일(W3b)이 맡기는 하위 작업: RoomScope.KINDS만 (브라우저 · 코드는 관리자의 로그인 · 저장소를 쓴다).
   * 다른 종류가 없으면 묻지 않는다
   */
  async assertKinds(actor: Actor, kinds: readonly string[]): Promise<void> {
    if (!RoomScope.outside(kinds)) return;
    const { roomOnly } = await this.placeFor(actor.requireSpace(), TaskRoomQuery.taskOf(actor));
    if (roomOnly)
      throw new RuleViolation(
        `작업장 요청의 일에서는 ${RoomScope.KINDS.join(' · ')} 일만 맡겨요`,
      ).because('room_only_kind');
  }

  /**
   * 회원 대화의 일(W3c)이 맡기는 하위 작업: 작업의 이번 달 예산이 남아야 한다 (닫혔으면 talk_closed, 다 썼으면 talk_budget).
   * 회원 대화가 아니면 묻지 않는다
   */
  async assertTalkBudget(actor: Actor): Promise<void> {
    const spaceId = actor.requireSpace();
    const { talkRoom } = await this.placeFor(spaceId, TaskRoomQuery.taskOf(actor));
    if (talkRoom === null) return;
    const budget = await this.jobRooms.talkBudget(this.sql, spaceId, talkRoom);
    await new RoomTalk(this.sql).assertBudget(spaceId, talkRoom, budget, new Date());
  }

  private async placeFor(spaceId: string, taskId: string) {
    const [row] = await this.sql<
      { room_id: string | null; room_only: boolean | null; talk_room: string | null }[]
    >`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload, space_id, 0 AS step FROM task.tasks
         WHERE id = ${taskId} AND space_id = ${spaceId}
        UNION ALL
        SELECT t.id, t.parent_id, t.payload, t.space_id, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      ), chat AS (
        -- 작업장 범위는 대화를 휴지통에 넣어도 그대로 (좁힌 도구가 풀리지 않게), 작업은 살아 있는 대화의 것만
        -- 바깥 요청의 대화(2026-12-07)도 좁힌 범위다: 관리자의 기록 · 커넥터 · 설정에 닿지 않는다
        SELECT CASE WHEN c.deleted_at IS NULL THEN c.room_id END AS room_id,
          (c.room_only OR c.service_key_id IS NOT NULL) AS room_only,
          CASE WHEN c.member_id IS NOT NULL THEN c.room_id END AS talk_room
        FROM (SELECT payload, space_id FROM up ORDER BY step DESC LIMIT 1) root
          JOIN task.chats c ON c.space_id = root.space_id
           AND c.id::text = root.payload->'chat'->>'chatId'
      )
      SELECT CASE WHEN (SELECT room_only FROM chat) THEN (SELECT room_id::text FROM chat)
        ELSE coalesce(
          (SELECT payload->>'room_id' FROM up
            WHERE payload->>'room_id' ~ '^[0-9a-f-]{36}$' ORDER BY step LIMIT 1),
          (SELECT room_id::text FROM chat))
        END AS room_id,
        (SELECT room_only FROM chat) AS room_only, (SELECT talk_room::text FROM chat) AS talk_room`;
    const talkRoom = row?.talk_room ?? null;
    return { roomId: row?.room_id ?? null, roomOnly: row?.room_only === true, talkRoom };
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
