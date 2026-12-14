import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, JobRooms, NotFound } from '../../platform';
import { Approval } from '../approval/approval';
import { ApprovalBrief } from '../approval/approval-brief.policy';
import { Task } from '../task/task';
import type { ApprovalRow, ChatPauseRow, ChatRow, TaskRow } from '../task.tables';
import type { ChatIdInput, ListChatsInput } from './chat.input';
import {
  type ChatApprovalRow,
  type ChatAutomationRow,
  type ChatCardOutputRow,
  type ChatCardTaskRow,
  ChatCardView,
  ChatDetailView,
  ChatListView,
  type ChatOutputRow,
  type ChatPartnerRow,
  type ChatRoomRow,
  type ChatTeamRow,
  type ChatTokenRow,
  type ChatTurnTaskRow,
  ChatTurnView,
  type ChatUpdateLine,
} from './chat.view';
import { ChatRequest } from './chat-request.policy';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';
import { ChatTokens } from './chat-tokens.policy';
import { ChatUpdateQuery } from './chat-update.query';
import { ReviewLoop } from './review-loop.policy';
import { TurnBudgetQuery } from './turn-budget.query';
import { TurnDeliver } from './turn-deliver.policy';

// 대화 읽기 (관리자만). 회차는 작업이라 그 대화의 회차 request_id로 작업을 찾는다.
// 결과물 · 기다리는 결재는 회차 작업과 그 아래 하위 작업(위임) 모두에서 모은다: 대표에게 말하면 에이전트들이 일한다.
// 상세에는 상태(ChatUpdateQuery와 같은 규칙) · 최근 소식(과정)을 함께 싣는다 (2차 1-1).
// O-2 전에 맡기 전이던 대화는 회차가 없고 첫 메시지(pending)를 싣는다
@Injectable()
export class ChatQuery extends BaseQuery {
  private static readonly PAGE = 100;
  /** 상세에 싣는 최근 회차 수 */
  private static readonly TURNS = 100;
  /** 상세에 싣는 최근 소식 수 */
  private static readonly NEWS = 50;

  constructor(
    db: Database,
    private readonly updates: ChatUpdateQuery,
    private readonly jobRooms: JobRooms,
    private readonly budgets: TurnBudgetQuery,
  ) {
    super(db);
  }

  /** 대화 목록 (최근 것부터): 맡은 에이전트의 이름과 상태 (상태판과 같은 규칙). 앱을 주면 그 앱의 대화만 (스토어 2단계) */
  async list(actor: Actor, req: ListChatsInput): Promise<ChatListView> {
    const rows = await this.updates.ownerBoard(actor, null, ChatQuery.PAGE, req.q, req.projectId);
    if (rows.length === 0) return new ChatListView(rows);
    return new ChatListView(
      rows,
      await this.tokensByChat(
        actor.requireSpace(),
        rows.map((r) => r.id),
      ),
    );
  }

  async get(actor: Actor, req: ChatIdInput): Promise<ChatDetailView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [chat] = await this.sql<ChatRow[]>`
      SELECT * FROM task.chats WHERE space_id = ${spaceId} AND id = ${req.id} AND deleted_at IS NULL`;
    if (!chat) throw new NotFound('대화를 찾을 수 없어요');
    const ids = ChatRequest.turns(chat.id, chat.turns - ChatQuery.TURNS + 1, chat.turns);
    // 서로 기다리지 않는 읽기는 함께 보낸다 (2026-11-24 속도: 차례로 열 번 넘게 왕복하던 것)
    const [[partner], views, [board], news, automations, card, team, tokens, budget, [pause]] =
      await Promise.all([
        this.sql<ChatPartnerRow[]>`
        SELECT name, status, deleted_at FROM task.agents WHERE id = ${chat.agent_id}`,
        this.turns(spaceId, ids).then((turns) => this.views(spaceId, turns)),
        this.updates.ownerBoard(actor, chat.id),
        this.news(chat.id),
        this.automations(spaceId, chat.id),
        this.card(chat),
        this.team(spaceId, chat.id),
        this.tokens(spaceId, chat.id).then((rows) => ChatTokens.usage(rows)),
        this.budgets.percentOf(actor, chat.id, new Date()),
        this.sql<Pick<ChatPauseRow, 'started_at'>[]>`
        SELECT started_at FROM task.chat_pauses WHERE chat_id = ${chat.id} AND ended_at IS NULL`,
      ]);
    // 맡을 에이전트를 묻는 질문은 O-2에서 없앴다 (상대는 늘 대표). 칸은 O-3에서 지운다
    return new ChatDetailView(
      chat,
      partner ?? null,
      views,
      board ?? null,
      news,
      automations,
      card,
      team,
      tokens,
      budget,
      pause?.started_at ?? null,
    );
  }

  /**
   * 이 대화의 일이 쓴 토큰 (O-1): 회차 · 덧붙인 말의 답 · 검토(request_id `chat:<대화>:<회차>…`) · O-2 전의 배정(`chat-route:<대화>:`)과
   * 그 아래 하위 작업 전부의 실행 기록. 회차는 맨 위 작업의 request_id 세 번째 칸 (배정은 null)
   */
  private tokens(spaceId: string, chatId: string): Promise<ChatTokenRow[]> {
    return this.sql<ChatTokenRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id, request_id AS root FROM task.tasks
        WHERE space_id = ${spaceId}
          AND (request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
            OR request_id LIKE ${`${ChatRequest.route(chatId)}%`})
        UNION ALL
        SELECT c.id, tree.root FROM task.tasks c JOIN tree ON c.parent_id = tree.id
      )
      SELECT
        CASE WHEN tree.root LIKE ${`${ChatRequest.TURN_PREFIX}%`} AND split_part(tree.root, ':', 3) ~ '^[0-9]+$'
          THEN split_part(tree.root, ':', 3)::int END AS turn,
        t.agent_id, a.name AS agent, sum(e.tokens)::bigint AS tokens
      FROM tree
      JOIN task.tasks t ON t.id = tree.id
      JOIN task.task_events e ON e.task_id = tree.id AND e.tokens > 0
      LEFT JOIN task.agents a ON a.id = t.agent_id
      GROUP BY 1, t.agent_id, a.name
      HAVING sum(e.tokens) > 0`;
  }

  /** 대화마다 쓴 토큰의 합 (목록, O-1). 대화 상세의 usage.tokens와 같은 수 */
  private async tokensByChat(
    spaceId: string,
    chatIds: readonly string[],
  ): Promise<Map<string, number>> {
    // 대화마다 request_id의 앞부분 범위(`chat:<대화>:` 이상 `chat:<대화>;` 미만, ';'는 ':' 다음 글자)로 색인
    // tasks_request_prefix를 탄다. 예전처럼 split_part로 거르면 공간의 작업 전부를 훑는다 (2026-11-24 속도)
    const turn = ChatRequest.TURN_PREFIX;
    const route = ChatRequest.ROUTE_PREFIX;
    const rows = await this.sql<{ chat_id: string; tokens: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT t.id, c.id AS chat_id FROM unnest(${chatIds as string[]}::text[]) AS c(id)
        JOIN task.tasks t ON t.space_id = ${spaceId}
          AND ((t.request_id ~>=~ (${turn} || c.id || ':') AND t.request_id ~<~ (${turn} || c.id || ';'))
            OR (t.request_id ~>=~ (${route} || c.id || ':') AND t.request_id ~<~ (${route} || c.id || ';')))
        UNION ALL
        SELECT x.id, tree.chat_id FROM task.tasks x JOIN tree ON x.parent_id = tree.id
      )
      SELECT tree.chat_id, sum(e.tokens)::bigint AS tokens
      FROM tree JOIN task.task_events e ON e.task_id = tree.id AND e.tokens > 0
      GROUP BY tree.chat_id`;
    return new Map(rows.map((r) => [r.chat_id, Number(r.tokens)]));
  }

  /**
   * 이 대화의 일(회차 · 덧붙인 말의 답 · 검토, request_id `chat:<대화>:`)과 그 아래에서 끝나지 않은 작업 (2026-11-15).
   * 끝나지 않은 하위 작업의 위 작업은 늘 하위 작업을 기다리는 중이라, 끝나지 않은 것만 따라 내려가면 된다
   */
  private team(spaceId: string, chatId: string): Promise<ChatTeamRow[]> {
    const open = ChatQuery.OPEN as string[];
    return this.sql<ChatTeamRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks
        WHERE space_id = ${spaceId} AND request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`}
          AND status = ANY(${open}::text[])
        UNION ALL
        SELECT c.id FROM task.tasks c JOIN tree ON c.parent_id = tree.id
        WHERE c.status = ANY(${open}::text[])
      )
      SELECT t.id, t.agent_id, t.title, t.kind, t.status, t.version, t.wait_reason, t.wait_until, t.created_at, t.parent_id,
        a.name AS agent, last.body AS last_event,
        CASE
          WHEN t.status = ${Task.QUEUED} THEN 'lease'
          WHEN t.status = ${Task.WAITING} AND t.wait_reason = 'approval' THEN 'approve'
          WHEN t.status = ${Task.WAITING} THEN 'run'
          WHEN EXISTS (SELECT 1 FROM task.outputs o WHERE o.run_id = run.id) THEN 'upload'
          WHEN last.kind = 'result' THEN 'check'
          WHEN last.at >= run.started_at THEN 'run'
          ELSE 'prepare'
        END AS stage
      FROM tree JOIN task.tasks t ON t.id = tree.id
      LEFT JOIN task.agents a ON a.id = t.agent_id
      LEFT JOIN LATERAL (SELECT e.body, e.kind, e.at FROM task.task_events e
        WHERE e.task_id = t.id AND e.body <> '' ORDER BY e.id DESC LIMIT 1) last ON true
      LEFT JOIN LATERAL (SELECT r.id, r.started_at FROM task.task_runs r
        WHERE r.task_id = t.id ORDER BY r.seq DESC LIMIT 1) run ON true
      ORDER BY t.created_at, t.id`;
  }

  /** 기다리는 결과 카드: 실린 결재 · 결과물, 받을 것의 검사, 그 회차의 검토 (2차 2단계) */
  private async card(chat: ChatRow): Promise<ChatCardView | null> {
    const [card] = await this.sql<ApprovalRow[]>`
      SELECT * FROM task.approvals
      WHERE action = ${Approval.CARD} AND target_id = ${chat.id} AND status = ${Approval.PENDING}`;
    if (!card) return null;
    const actions = await this.sql<ApprovalRow[]>`
      SELECT * FROM task.approvals
      WHERE card_id = ${card.id} AND status = ${Approval.PENDING} ORDER BY id`;
    const outputs = await this.sql<ChatCardOutputRow[]>`
      SELECT id, name, kind, mime, task_id FROM task.outputs
      WHERE card_id = ${card.id} AND deleted_at IS NULL ORDER BY id`;
    const makers = [
      ...new Set([...actions.map((a) => a.task_id), ...outputs.map((o) => o.task_id)]),
    ].filter((id): id is string => id !== null);
    const tasks = await this.sql<ChatCardTaskRow[]>`
      SELECT id, result FROM task.tasks WHERE id = ANY(${makers}::uuid[])`;
    const [review] = await this.sql<Pick<TaskRow, 'status' | 'result'>[]>`
      SELECT status, result FROM task.tasks
      WHERE space_id = ${chat.space_id}
        AND request_id = ${ChatRequest.review(chat.id, card.target_version)}`;
    // 카드의 회차와 그 앞 회차들 (받을 것은 마지막 회차의 값)
    const turns = await this.sql<Pick<TaskRow, 'payload'>[]>`
      SELECT payload FROM task.tasks
      WHERE space_id = ${chat.space_id}
        AND request_id = ANY(${ChatRequest.turns(chat.id, card.target_version - ReviewLoop.ROUNDS_MAX - 1, card.target_version)}::text[])
      ORDER BY created_at, id`;
    // 받을 것: 카드의 회차에 대표가 정한 값, 없으면 대화의 값 (O-3)
    const deliver = TurnDeliver.effective(turns.at(-1)?.payload, chat.deliver);
    const missing = ChatResult.missing(
      deliver,
      actions.map((a) => a.action),
      outputs.map((o) => o.name),
    );
    const said = review?.status === Task.DONE ? ChatResult.textOf(review.result) : '';
    return new ChatCardView(
      card,
      actions,
      outputs,
      tasks,
      deliver,
      // 받을 것이 아직 없어도 승인 뒤 이어서 낼 것이면 그렇게 보인다 (스토어 2-6)
      {
        passed: missing === null,
        continues: missing !== null && ChatResult.continuesAfter(actions),
        // 검토 루프의 기록 (ReviewLoop): 루프를 돌지 않은 회차의 카드면 null
        gate: ReviewLoop.trailOf(card.payload),
      },
      said ? ChatReview.parse(said) : null,
      new Map(actions.map((a) => [a.id, ApprovalBrief.of(a)])),
    );
  }

  /** 이 대화에 회차를 쌓는 자동화 (O-3, 대화 레시피의 chat_id) */
  private automations(spaceId: string, chatId: string): Promise<ChatAutomationRow[]> {
    return this.sql<ChatAutomationRow[]>`
      SELECT id, title, enabled, trigger, mode, weekdays, every_hours, every_minutes, next_run_at,
        CASE WHEN at_minute IS NULL THEN NULL
          ELSE lpad((at_minute / 60)::text, 2, '0') || ':' || lpad((at_minute % 60)::text, 2, '0') END AS at_time
      FROM task.schedules
      WHERE space_id = ${spaceId} AND chat_id = ${chatId} AND destination = 'chat'
      ORDER BY created_at, id`;
  }

  /** 이 대화의 최근 소식 (오래된 것부터) */
  private news(chatId: string): Promise<ChatUpdateLine[]> {
    return this.sql<ChatUpdateLine[]>`
      SELECT * FROM (
        SELECT u.*, a.name AS agent
        FROM task.chat_updates u
        LEFT JOIN task.agents a ON a.id = u.agent_id
        WHERE u.chat_id = ${chatId} ORDER BY u.n DESC LIMIT ${ChatQuery.NEWS}
      ) recent ORDER BY n`;
  }

  /** 회차마다 그 아래의 결과물 · 기다리는 결재를 붙인다 */
  private async views(spaceId: string, turns: readonly ChatTurnTaskRow[]): Promise<ChatTurnView[]> {
    const roots = turns.map((t) => t.id);
    const [outputs, approvals, rooms] = await Promise.all([
      this.outputs(roots),
      this.approvals(roots),
      this.rooms(spaceId, roots),
    ]);
    return turns.map((t) => new ChatTurnView(t, outputs, approvals, rooms.get(t.id) ?? []));
  }

  /** 회차마다 그 아래(하위 작업 포함)의 일이 연 작업 (회차에 연 작업 카드, 2026-12-07). 작업은 workshop이 JobRooms로 준다 */
  private async rooms(
    spaceId: string,
    roots: readonly string[],
  ): Promise<Map<string, ChatRoomRow[]>> {
    const byTurn = new Map<string, ChatRoomRow[]>();
    if (roots.length === 0) return byTurn;
    const tree = await this.sql<{ id: string; root: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT id, id AS root FROM task.tasks WHERE id = ANY(${roots as string[]}::uuid[])
        UNION ALL
        SELECT c.id, tree.root FROM task.tasks c JOIN tree ON c.parent_id = tree.id)
      SELECT id, root FROM tree`;
    const rootOf = new Map(tree.map((r) => [r.id, r.root]));
    const opened = await this.jobRooms.openedBy(this.sql, spaceId, [...rootOf.keys()]);
    for (const { taskId, ...room } of opened) {
      const root = rootOf.get(taskId);
      if (root) byTurn.set(root, [...(byTurn.get(root) ?? []), room]);
    }
    return byTurn;
  }

  private turns(spaceId: string, ids: readonly string[]): Promise<ChatTurnTaskRow[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.sql<ChatTurnTaskRow[]>`
      SELECT t.*,
        (SELECT e.body FROM task.task_events e
          WHERE e.task_id = t.id AND e.body <> '' ORDER BY e.id DESC LIMIT 1) AS last_event,
        (SELECT count(*)::int FROM task.tasks c
          WHERE c.parent_id = t.id AND c.status = ANY(${ChatQuery.OPEN}::text[])) AS open_subtasks,
        EXISTS (SELECT 1 FROM task.tasks r
          WHERE r.space_id = t.space_id AND r.status = ANY(${ChatQuery.OPEN}::text[])
            AND r.request_id IN (t.request_id || ':review', t.request_id || ':accept')) AS checking
      FROM task.tasks t
      WHERE t.space_id = ${spaceId} AND t.request_id = ANY(${ids as string[]}::text[])
      ORDER BY t.created_at, t.id`;
  }

  /** 회차마다 그 아래(하위 작업 포함)에서 만든 결과물 (휴지통 제외) */
  private outputs(roots: readonly string[]): Promise<ChatOutputRow[]> {
    if (roots.length === 0) return Promise.resolve([]);
    return this.sql<ChatOutputRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id, id AS root FROM task.tasks WHERE id = ANY(${roots as string[]}::uuid[])
        UNION ALL
        SELECT c.id, tree.root FROM task.tasks c JOIN tree ON c.parent_id = tree.id)
      SELECT tree.root, o.id, o.name, o.kind, o.shot FROM tree
      JOIN task.outputs o ON o.task_id = tree.id AND o.deleted_at IS NULL
      ORDER BY o.id`;
  }

  /**
   * 회차마다 그 아래(하위 작업 포함)에서 기다리는 결재.
   * held = false: 결과 카드에 싣지 않는 결재(바로 알리는 동작), 대화 안에서 바로 결정한다.
   * held = true: 결과 카드를 기다리는 결재(chat_id가 있고 아직 카드에 안 실림), 검토 루프가 끝나면 카드로 올라온다 (2026-12-13)
   */
  private approvals(roots: readonly string[]): Promise<ChatApprovalRow[]> {
    if (roots.length === 0) return Promise.resolve([]);
    return this.sql<ChatApprovalRow[]>`
      WITH RECURSIVE tree AS (
        SELECT id, id AS root FROM task.tasks WHERE id = ANY(${roots as string[]}::uuid[])
        UNION ALL
        SELECT c.id, tree.root FROM task.tasks c JOIN tree ON c.parent_id = tree.id)
      SELECT tree.root, a.id, a.action, (a.chat_id IS NOT NULL) AS held FROM tree
      JOIN task.approvals a ON a.task_id = tree.id AND a.status = ${Approval.PENDING}
        AND a.card_id IS NULL
      ORDER BY a.id`;
  }

  private static readonly OPEN: readonly string[] = [Task.QUEUED, Task.RUNNING, Task.WAITING];
}
