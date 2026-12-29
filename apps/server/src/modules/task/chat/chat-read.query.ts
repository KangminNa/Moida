import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  BaseQuery,
  type ChatTarget,
  Database,
  NotFound,
  RuleViolation,
  SensitivePolicy,
  type TaskHost,
} from '../../platform';
import { TaskKinds } from '../task/task-kinds';
import { TaskStates } from '../task/task-states.policy';
import { chatPauses, chats } from '../task.schema';
import type { TaskRow } from '../task.tables';
import { ChatHistory, type ChatTurnRow } from './chat-history.policy';
import type { ChatReadInput } from './chat-read.input';
import { ChatReadView } from './chat-read.view';
import { ChatRequest } from './chat-request.policy';

// 대화의 앞 회차 당겨 읽기 (S1c 2026-12-16, docs/세션.md 7장). 회차 작업에 싣는 앞 대화(ChatHistory)는 마지막 4회차만
// 다 싣고 그 앞은 제목 줄이라, Moda(작업 토큰)가 필요한 회차를 여기서 읽는다. 같은 공간의 대화는 어느 것이든 (Moda는 비공개도 읽는다).
// 도구를 좁힌 일(코드 일)은 맡긴 대화만
@Injectable()
export class ChatReadQuery extends BaseQuery {
  /** 말 · 답 하나의 길이 */
  static readonly TEXT_MAX = 8000;

  constructor(
    db: Database,
    private readonly sensitive: SensitivePolicy,
  ) {
    super(db);
  }

  async read(actor: Actor, req: ChatReadInput): Promise<ChatReadView> {
    const agent = AgentActor.require(actor);
    const own =
      req.chatId === null || agent.narrowed
        ? await this.chatOfTask(agent.spaceId, agent.taskId)
        : null;
    if (agent.narrowed && req.chatId !== null && req.chatId !== own)
      throw new NotFound('대화를 찾을 수 없어요');
    const chatId = req.chatId ?? own;
    if (chatId === null) throw new RuleViolation('대화의 일이 아니에요. chat_id를 적어 주세요');
    const chat = await this.row(chats, { space_id: agent.spaceId, id: chatId });
    if (!chat) throw new NotFound('대화를 찾을 수 없어요');
    const to = Math.min(req.toTurn, chat.turns);
    const ids = ChatRequest.turns(chat.id, req.fromTurn, to);
    const rows =
      ids.length === 0
        ? []
        : await this.sql<(ChatTurnRow & { created_at: Date })[]>`
            SELECT id, instruction, result, status, wait_reason, payload, created_at FROM task.tasks
             WHERE space_id = ${agent.spaceId} AND request_id = ANY(${ids}::text[])
             ORDER BY created_at, id`;
    const turns = rows.map((row) => ({
      turn: ChatHistory.turnOf(row),
      instruction: ChatReadQuery.cut(this.sensitive.hide(row.instruction)),
      answer: ChatReadQuery.cut(this.sensitive.hide(ChatHistory.answerOf(row))),
      status: row.status,
      created_at: row.created_at,
    }));
    return new ChatReadView(chat, turns, to < chat.turns ? to + 1 : null);
  }

  /** 작업 토큰의 일이 속한 대화와 그 대화가 고른 컴퓨터 (T3, platform ChatTargets). 대화의 일이 아니면 null */
  async targetOf(actor: Actor): Promise<ChatTarget | null> {
    if (!(actor instanceof AgentActor)) return null;
    const agent = AgentActor.require(actor);
    const chatId = await this.chatOfTask(agent.spaceId, agent.taskId);
    if (chatId === null) return null;
    const chat = await this.row(chats, { space_id: agent.spaceId, id: chatId });
    return chat ? { chatId, hubId: chat.target_hub_id ?? null } : null;
  }

  /** 일 하나가 도는 곳 (M3, platform ChatTargets.hostOf): 끝나지 않았는가 · 손을 놓았는가(끝남 · 대화를 멈춤) · 쥔 컴퓨터 · 대화. 없는 일이면 null */
  async hostOf(spaceId: string, taskId: string): Promise<TaskHost | null> {
    const [row] = await this.sql<Pick<TaskRow, 'status' | 'runs_on' | 'payload'>[]>`
      SELECT status, runs_on, payload FROM task.tasks
      WHERE space_id = ${spaceId} AND id = ${taskId}`;
    if (!row) return null;
    const open = ['running', 'waiting'].includes(row.status);
    const chatId = await this.chatOfTask(spaceId, taskId);
    const paused =
      chatId !== null &&
      (await this.exists(chatPauses, { space_id: spaceId, chat_id: chatId, ended_at: null }));
    const over = paused || TaskStates.isFinished(row.status);
    const arrived = TaskKinds.arrived(row.payload as Record<string, unknown> | null);
    return { open, over, runsOn: row.runs_on, chatId, arrived };
  }

  /** 그 대화의 일이 지금 도는가 (O2, platform ChatTargets.busy) */
  async busy(spaceId: string, chatId: string): Promise<boolean> {
    const [row] = await this.sql<{ one: number }[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT 1 AS one FROM tree JOIN task.tasks t ON t.id = tree.id
      WHERE t.status IN ('running', 'waiting') LIMIT 1`;
    return row !== undefined;
  }

  /** 그 컴퓨터에서 일이 도는 대화들의 폴더 (O3, platform ChatTargets.workingIn) */
  async workingIn(spaceId: string, hubId: string): Promise<string[]> {
    const rows = await this.sql<{ dir: string }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload, 0 AS step FROM task.tasks
        WHERE space_id = ${spaceId} AND status IN ('running', 'waiting')
        UNION ALL
        SELECT t.id, t.parent_id, t.payload, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT DISTINCT coalesce(c.work_path, c.work_dir) AS dir
      FROM up JOIN task.chats c ON c.id::text = up.payload->'chat'->>'chatId'
      WHERE up.parent_id IS NULL AND c.space_id = ${spaceId} AND c.target_hub_id = ${hubId}
        AND c.work_dir IS NOT NULL
      UNION
      -- 나눈 일은 자기 사본에서 (O4a)
      SELECT payload->>'workDir' FROM task.tasks WHERE space_id = ${spaceId} AND runs_on = ${hubId}
        AND status = 'running' AND payload ? 'part'`;
    return rows.map((row) => row.dir);
  }

  /** 그 일이거나 그 위의 일인 후보 (O4b, platform ChatTargets.rivalOf). 후보의 일이 아니면 null */
  async rivalOf(spaceId: string, taskId: string): Promise<string | null> {
    const [row] = await this.sql<{ id: string }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, payload ? 'rival' AS rival, 0 AS step FROM task.tasks
        WHERE space_id = ${spaceId} AND id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, t.payload ? 'rival', up.step + 1 FROM task.tasks t
        JOIN up ON t.id = up.parent_id WHERE up.step < 10
      )
      SELECT id FROM up WHERE rival LIMIT 1`;
    return row?.id ?? null;
  }

  /** 일의 맨 위 작업이 가리키는 대화 (대화의 일이 아니면 null) */
  private async chatOfTask(spaceId: string, taskId: string): Promise<string | null> {
    const [row] = await this.sql<{ chat_id: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step FROM task.tasks WHERE space_id = ${spaceId} AND id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT root.payload->'chat'->>'chatId' AS chat_id FROM task.tasks root
      WHERE root.id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)`;
    return row?.chat_id ?? null;
  }

  private static cut(text: string): string {
    return text.length > ChatReadQuery.TEXT_MAX
      ? `${text.slice(0, ChatReadQuery.TEXT_MAX)} …(줄임)`
      : text;
  }
}
