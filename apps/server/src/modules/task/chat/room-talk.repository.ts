import { BaseRepository, type Row } from '../../platform';
import type { CostRow } from '../usage/run-cost.policy';
import { ChatRequest } from './chat-request.policy';
import { ChatUpdates } from './chat-update.policy';
import type { TalkLineRow } from './room-talk.view';

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3): 작업 × 회원마다 대화 하나 (task.chats.member_id).
// 회원 대화의 일인지는 맨 위 일의 대화로 정한다 (payload에 표시를 두지 않는다: 하위 작업 · 검토도 함께 걸린다)
export class RoomTalkRepository extends BaseRepository<never> {
  protected toEntity(_row: Row): never {
    throw new Error('회원 대화는 대화(ChatRepository)로 저장한다');
  }

  /** 같은 회원 · 작업의 말하기를 줄 세운다 (대화가 아직 없을 때도 한 번만 열게). 트랜잭션이 끝나면 풀린다 */
  async lockTalk(roomId: string, memberId: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.room_talk:${roomId}:${memberId}`}, 0))`;
  }

  /** 회원이 볼 줄: 회차 · 덧붙인 말의 답(검토 · 확인은 빼고)과 덧붙인 말, 오래된 것부터 최근 200개 */
  lines(spaceId: string, chatId: string): Promise<TalkLineRow[]> {
    const prefix = `${ChatRequest.TURN_PREFIX}${chatId}:`;
    return this.sql<TalkLineRow[]>`
      SELECT * FROM (
        SELECT CASE WHEN t.request_id LIKE '%:reply:%' THEN 'reply' ELSE 'turn' END AS kind,
          t.instruction AS text, t.status, t.result, t.created_at AS at, t.finished_at AS done
        FROM task.tasks t
        WHERE t.space_id = ${spaceId} AND t.request_id LIKE ${`${prefix}%`}
          AND substr(t.request_id, ${prefix.length + 1}) ~ '^[0-9]+(:reply:[0-9]+)?$'
        UNION ALL
        SELECT 'appended', u.text, NULL, NULL, u.created_at, NULL
        FROM task.chat_updates u
        WHERE u.space_id = ${spaceId} AND u.chat_id = ${chatId} AND u.kind = ${ChatUpdates.APPENDED}
        ORDER BY at DESC LIMIT 200
      ) recent ORDER BY at, kind`;
  }

  /** 이 작업의 회원 대화들(휴지통 포함: 쓴 돈은 남는다)의 일과 그 아래가 since 뒤에 시작한 실행 (비용 합, CostRow) */
  costSince(spaceId: string, roomId: string, since: Date): Promise<CostRow[]> {
    return this.sql<CostRow[]>`
      WITH RECURSIVE tree AS (
        SELECT t.id FROM task.chats c
          JOIN task.tasks t ON t.space_id = c.space_id
           AND t.request_id LIKE ${ChatRequest.TURN_PREFIX} || c.id::text || ':%'
        WHERE c.space_id = ${spaceId} AND c.room_id = ${roomId} AND c.member_id IS NOT NULL
        UNION ALL
        SELECT k.id FROM task.tasks k JOIN tree ON k.parent_id = tree.id
      )
      SELECT u.tool, u.model, u.method, (u.cost_micros IS NOT NULL) AS reported,
        count(*)::int AS runs,
        sum(u.input_tokens)::bigint AS input_tokens, sum(u.output_tokens)::bigint AS output_tokens,
        sum(u.cache_read_tokens)::bigint AS cache_read_tokens,
        sum(u.cache_write_tokens)::bigint AS cache_write_tokens,
        sum(u.cost_micros)::bigint AS cost_micros
      FROM tree JOIN task.run_usage u ON u.task_id = tree.id
      WHERE u.started_at >= ${since}
      GROUP BY u.tool, u.model, u.method, (u.cost_micros IS NOT NULL)`;
  }

  /**
   * 일들 가운데 API 키 엔진으로만 도는 것 (일을 빌려 줄 때): 맨 위 일의 대화가 회원 대화(member_id · room_id)이거나
   * 바깥 요청의 대화(service_key_id, 2026-12-07)인 것. 대화를 휴지통에 넣어도 그대로 (돈을 내는 길이 바뀌지 않게, 원칙 9)
   */
  async keyedTasks(spaceId: string, taskIds: readonly string[]): Promise<Set<string>> {
    if (taskIds.length === 0) return new Set();
    const rows = await this.sql<{ id: string }[]>`
      WITH RECURSIVE up AS (
        SELECT id AS start, parent_id, payload, 0 AS step FROM task.tasks
        WHERE space_id = ${spaceId} AND id = ANY(${taskIds as string[]}::uuid[])
        UNION ALL
        SELECT up.start, t.parent_id, t.payload, up.step + 1
        FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT up.start AS id FROM up
        JOIN task.chats c ON c.space_id = ${spaceId} AND c.id::text = up.payload->'chat'->>'chatId'
      WHERE up.parent_id IS NULL
        AND ((c.member_id IS NOT NULL AND c.room_id IS NOT NULL) OR c.service_key_id IS NOT NULL)`;
    return new Set(rows.map((r) => r.id));
  }
}
