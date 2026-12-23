import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  PastSessions,
  type TakenSources,
  type TeamNames,
  TeamPeople,
} from '../../platform';
import type { ChatRow, TaskRow } from '../task.tables';
import { ChatHistory, type ChatTurnRow } from './chat-history.policy';
import { ChatRequest } from './chat-request.policy';
import { ChatTaken, type TakenPart, type TakenRoom } from './chat-taken.policy';

type TakenRow = Pick<ChatRow, 'taken_chat_id' | 'taken_session_id' | 'taken_turn'>;
type HeadRow = TakenRow & Pick<ChatRow, 'id' | 'title' | 'owner_id'>;
type Payload = Readonly<Record<string, unknown>>;

// 이어받은 앞 이야기 읽기 (O5c 2026-12-23, docs/팀.md 8장). 옮겨 적은 것이 없어서 일을 빌려줄 때마다 원본에서 정한 회차까지만 읽는다:
// 원본의 뒤 회차는 들어오지 않고, 원본을 휴지통에 넣거나 그 사람을 내보내도 이어진다
@Injectable()
export class ChatTakenQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly past: PastSessions,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  /** 앞 이야기를 붙인 payload. 이어받은 대화의 회차나 그 후보(O4b)가 아니면 null */
  async payloadOf(
    actor: Actor,
    task: Readonly<Pick<TaskRow, 'space_id' | 'payload' | 'parent_id'>>,
  ): Promise<Payload | null> {
    const payload = (task.payload ?? {}) as Payload;
    const key = payload.rival === undefined ? 'chat' : 'rival';
    const box = payload[key] as { chatId?: string; history?: Record<string, string>[] } | undefined;
    if (!Array.isArray(box?.history)) return null;
    const row = await this.takenRow(task.space_id, box.chatId ?? null, task.parent_id);
    if (!row?.taken_turn) return null;
    const names = await this.people.of(actor);
    const parts = await this.parts(task.space_id, row, ChatTaken.roomOf(box.history), names);
    return { ...payload, [key]: { ...box, history: ChatTaken.merge(box.history, parts) } };
  }

  /** 이어받은 원본들 (platform ChatTargets): 자동으로 붙이는 지난 세션에서 뺀다. 뒤 회차가 들어오지 않게 */
  async sources(spaceId: string, chatId: string): Promise<TakenSources> {
    const rows = await this.sql<TakenRow[]>`
      WITH RECURSIVE up AS (
        SELECT taken_chat_id, taken_session_id, taken_turn, 1 AS step FROM task.chats
        WHERE space_id = ${spaceId} AND id = ${chatId}
        UNION ALL
        SELECT c.taken_chat_id, c.taken_session_id, c.taken_turn, up.step + 1
        FROM up JOIN task.chats c ON c.id = up.taken_chat_id WHERE up.step < ${ChatTaken.DEPTH}
      )
      SELECT * FROM up WHERE taken_turn IS NOT NULL`;
    return {
      chatIds: rows.flatMap((r) => r.taken_chat_id ?? []),
      sessionIds: rows.flatMap((r) => r.taken_session_id ?? []),
    };
  }

  /** 대화의 회차들 (to회차까지 끝에서 count개) */
  async turns(spaceId: string, chatId: string, to: number, count: number) {
    const ids = ChatRequest.turns(chatId, to - count + 1, to);
    const rows = await this.sql<(ChatTurnRow & { created_at: Date })[]>`
      SELECT id, instruction, result, status, wait_reason, payload, created_at FROM task.tasks
       WHERE space_id = ${spaceId} AND request_id = ANY(${ids}::text[]) ORDER BY created_at, id`;
    return rows.map((row) => ({
      n: ChatHistory.turnOf(row),
      at: row.created_at,
      ask: row.instruction,
      answer: ChatHistory.answerOf(row),
      done: !ChatHistory.waiting(row),
    }));
  }

  private async takenRow(
    spaceId: string,
    chatId: string | null,
    parentId: string | null,
  ): Promise<TakenRow | null> {
    const [row] = await this.sql<TakenRow[]>`
      SELECT taken_chat_id, taken_session_id, taken_turn FROM task.chats
       WHERE space_id = ${spaceId} AND id = coalesce(${chatId}::uuid, (
         SELECT (payload->'chat'->>'chatId')::uuid FROM task.tasks WHERE id = ${parentId}))`;
    return row ?? null;
  }

  /** 가까운 원본부터 자리가 남는 동안. 바로 앞의 원본은 자리가 없어도 이름은 싣는다 */
  private async parts(
    spaceId: string,
    from: TakenRow,
    room: TakenRoom,
    names: TeamNames,
  ): Promise<TakenPart[]> {
    const parts: TakenPart[] = [];
    let left = room.full + room.titles;
    for (let at: TakenRow | null = from; at?.taken_turn; ) {
      if (parts.length === ChatTaken.DEPTH || (parts.length > 0 && left <= 0)) break;
      const turn = at.taken_turn;
      if (at.taken_session_id) {
        const id = at.taken_session_id;
        const head = await this.past.open.nameOf(spaceId, id);
        const turns = await this.past.open.turns(id, turn, left, ChatHistory.TEXT_MAX + 1);
        parts.push({
          person: names.nameOf(head?.ownerId ?? null),
          title: head?.title ?? '제목 없음',
          turn,
          read: `session_outline · session_read(session_id ${id})`,
          turns,
        });
        break;
      }
      const [head]: HeadRow[] = await this.sql<HeadRow[]>`
        SELECT id, title, owner_id, taken_chat_id, taken_session_id, taken_turn FROM task.chats
         WHERE space_id = ${spaceId} AND id = ${at.taken_chat_id ?? null}`;
      if (!head) break;
      const turns = left > 0 ? await this.turns(spaceId, head.id, turn, left) : [];
      parts.push({
        person: names.nameOf(head.owner_id),
        title: head.title,
        turn,
        read: `chat_read(chat_id ${head.id})`,
        turns,
      });
      left -= turns.length;
      at = head;
    }
    return parts;
  }
}
