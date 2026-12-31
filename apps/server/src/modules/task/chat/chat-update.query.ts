import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  ChangeStream,
  Database,
  Forbidden,
  HubDevices,
  RuleViolation,
} from '../../platform';
import { Approval } from '../approval/approval';
import { JobChatView } from '../task/job-parts.view';
import { Task } from '../task/task';
import type { ChatBoardRow, ChatUpdateLine } from './chat.view';
import { ChatProject } from './chat-project.policy';
import { ChatRequest } from './chat-request.policy';
import type { AgentUpdatesInput } from './chat-update.input';
import { ChatUpdates } from './chat-update.policy';
import { AgentUpdatesView } from './chat-update.view';

/** 기기의 범위: 연 기기와, Moida 앱이면 그 컴퓨터 */
interface DeviceScope {
  readonly id: string;
  readonly hubId: string | null;
}

// 대화의 소식 읽기 (MCP agent_updates, 2차 1-1). 기기의 권한으로 범위를 정한다:
//   delegate → 그 기기가 연 대화만 (Moida 앱이면 그 컴퓨터를 대상으로 한 대화도: 앱의 O.D가 답을 기다리는지 본다, V2), news(소식 기기, 훅 · 상태 줄) → 공간의 모든 대화 (읽기만)
// 커서(n)는 커밋 순서와 다를 수 있어서, 아직 끝나지 않은 트랜잭션보다 앞선 줄만 읽는다 (tx < pg_snapshot_xmin): 건너뛰지 않게.
// 새 소식이 없으면 wait_seconds까지 변경 신호를 기다린다 (트랜잭션 밖).
@Injectable()
export class ChatUpdateQuery extends BaseQuery {
  /** 커서 없이 부르면 최근 이만큼부터 */
  private static readonly RECENT = 20;
  private static readonly PAGE = 50;
  private static readonly SAID = 10;
  /** 후보를 고르라는 한 줄 (O4b) */
  private static readonly CHOOSE = '후보 가운데 하나를 골라 주세요';
  private static readonly BOARD = 20;
  /** 일에 실어 보내는 팀 소식 수 */
  private static readonly TEAM = 20;
  /** 신호를 놓쳐도 이만큼마다 다시 읽는다 */
  private static readonly RECHECK_MS = 5_000;
  private static readonly OPEN: readonly string[] = [Task.QUEUED, Task.RUNNING, Task.WAITING];

  constructor(
    db: Database,
    private readonly changes: ChangeStream,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  async updates(actor: Actor, req: AgentUpdatesInput): Promise<AgentUpdatesView> {
    if (actor.kind !== 'device' || !actor.id || !actor.spaceId) throw new Forbidden(Actor.NEWS);
    if (!actor.can(Actor.NEWS)) actor.assertCan(Actor.DELEGATE);
    const spaceId = actor.spaceId;
    // delegate 기기는 자기가 연 대화만, news 기기는 모든 대화
    const device = actor.can(Actor.NEWS)
      ? null
      : { id: actor.id, hubId: await this.hubDevices.hubOf(actor) };
    const project = ChatProject.of(req.project);
    const scope = [spaceId, device, req.chatId, project] as const;
    const last = await this.lastNumber(spaceId);
    if (req.after !== null && req.after > last)
      throw new RuleViolation(`없는 소식을 가리키는 커서예요 (지금 가장 큰 번호 ${last})`);
    const deadline = Date.now() + req.waitSeconds * 1000;
    for (;;) {
      const news = await this.news(...scope, req.after);
      const left = deadline - Date.now();
      if (news.length > 0 || left <= 0 || this.changes.closed) {
        const cursor = Number(news.at(-1)?.n ?? req.after ?? last);
        const said = req.after === null ? await this.said(spaceId, device, req.chatId) : null;
        return new AgentUpdatesView(news, cursor, await this.board(...scope), said);
      }
      await this.changes.wait(
        (signal) => signal.spaceId === spaceId && signal.topic === ChatUpdates.TOPIC,
        Math.min(left, ChatUpdateQuery.RECHECK_MS),
      );
    }
  }

  /** 지금 가장 큰 소식 번호 (ask_agent가 보내기 전에 잡아 두는 커서) */
  async cursorNow(actor: Actor): Promise<number> {
    return this.lastNumber(actor.requireSpace());
  }

  /**
   * ask_agent의 기다리기 (2026-11-27): 이 대화에 after 다음의 답(덧붙인 말의 답 · 최종 답 · 실패 · 질문)이 오거나 waitSeconds가 지날 때까지.
   * 그동안 쌓인 이 대화의 소식을 모두 돌려준다. 보낸 기기만 부르므로(ChatAskService.askWaiting) 범위는 그 기기의 그 대화
   */
  async answer(
    actor: Actor,
    chatId: string,
    after: number,
    waitSeconds: number,
  ): Promise<AgentUpdatesView> {
    actor.assertCan(Actor.DELEGATE);
    const spaceId = actor.requireSpace();
    const device = actor.id === null ? null : { id: actor.id, hubId: null };
    const scope = [spaceId, device, chatId, null] as const;
    const deadline = Date.now() + waitSeconds * 1000;
    for (;;) {
      const news = await this.news(...scope, after);
      const left = deadline - Date.now();
      if (
        news.some((u) => ChatUpdates.ANSWERS.includes(u.kind)) ||
        left <= 0 ||
        this.changes.closed
      )
        return new AgentUpdatesView(
          news,
          Number(news.at(-1)?.n ?? after),
          await this.board(...scope),
        );
      await this.changes.wait(
        (signal) => signal.spaceId === spaceId && signal.topic === ChatUpdates.TOPIC,
        Math.min(left, ChatUpdateQuery.RECHECK_MS),
      );
    }
  }

  /**
   * next_jobs: 빌려 주는 일이 대화의 일이면 덧붙인 말(이 회차 작업에)과 팀 소식(이 일 아래 작업들이 남긴 중간 보고 · 정한 것 · 가정,
   * 최근 TEAM개). 둘 다 없으면 null. 러너가 빌리는 중이라 호출자는 run 권한이다
   */
  async forJob(actor: Actor, taskId: string): Promise<JobChatView | null> {
    actor.assertCan(Actor.RUN);
    const sql = this.sql;
    // 첫 회차는 맡기 전에 글로 한 답(회차 작업이 없는 덧붙인 말)도 함께 받는다 (2차 1-5)
    const appended = await sql<ChatUpdateLine[]>`
      SELECT u.*, NULL AS agent FROM task.chat_updates u
      WHERE u.kind = ${ChatUpdates.APPENDED}
        AND (u.task_id = ${taskId} OR (u.task_id IS NULL AND u.chat_id = (
          SELECT (t.payload->'chat'->>'chatId')::uuid FROM task.tasks t WHERE t.id = ${taskId}
            AND t.request_id = ${ChatRequest.TURN_PREFIX} || (t.payload->'chat'->>'chatId') || ':1')))
      ORDER BY u.n`;
    const team = await sql<ChatUpdateLine[]>`
      WITH RECURSIVE tree AS (
        SELECT id FROM task.tasks WHERE parent_id = ${taskId}
        UNION ALL
        SELECT t.id FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT u.*, a.name AS agent FROM task.chat_updates u
      LEFT JOIN task.agents a ON a.id = u.agent_id
      WHERE u.task_id IN (SELECT id FROM tree)
        AND u.kind = ANY(${ChatUpdates.POSTED as string[]}::text[])
      ORDER BY u.n DESC LIMIT ${ChatUpdateQuery.TEAM}`;
    const view = new JobChatView(appended, team.reverse());
    return view.empty ? null : view;
  }

  /**
   * 관리자의 상태판 (대화 목록 · 상세): 공간의 대화 limit개, chatId를 주면 그 대화 하나.
   * q를 주면 제목이나 관리자가 보낸 메시지(회차의 지시, 서버가 연 회차는 빼고)에 그 글자가 든 대화만 (Moida 2 S6).
   * projectId를 주면 그 프로젝트에 묶인 대화만 (콘솔 K1)
   */
  ownerBoard(
    actor: Actor,
    chatId: string | null,
    limit = ChatUpdateQuery.BOARD,
    q: string | null = null,
    projectId: string | null = null,
  ) {
    actor.assertPerson();
    return this.board(actor.requireSpace(), null, chatId, null, limit, q, projectId);
  }

  private async lastNumber(spaceId: string): Promise<number> {
    const [row] = await this.sql<{ n: string | null }[]>`
      SELECT max(n) AS n FROM task.chat_updates WHERE space_id = ${spaceId}`;
    return Number(row?.n ?? 0);
  }

  /** 범위(공간 · 기기 · 대화 · 프로젝트) 안의 after 다음 소식. after가 없으면 최근 것 */
  private async news(
    spaceId: string,
    device: DeviceScope | null,
    chatId: string | null,
    project: string | null,
    after: number | null,
  ): Promise<ChatUpdateLine[]> {
    const sql = this.sql;
    const rows = await sql<ChatUpdateLine[]>`
      SELECT u.*, a.name AS agent
      FROM task.chat_updates u
      JOIN task.chats c ON c.id = u.chat_id
      LEFT JOIN task.agents a ON a.id = u.agent_id
      WHERE u.space_id = ${spaceId} AND c.deleted_at IS NULL
        ${this.opened(device)}
        ${chatId === null ? sql`` : sql`AND c.id = ${chatId}`}
        ${project === null ? sql`` : sql`AND c.project = ${project}`}
        -- 읽었다는 소식은 그 대화를 보는 화면에만
        ${chatId === null ? sql`AND u.kind <> ${ChatUpdates.HEARD}` : sql``}
        AND u.tx < pg_snapshot_xmin(pg_current_snapshot())
        ${after === null ? sql`` : sql`AND u.n > ${after}`}
      ORDER BY u.n ${after === null ? sql`DESC` : sql`ASC`}
      LIMIT ${after === null ? ChatUpdateQuery.RECENT : ChatUpdateQuery.PAGE}`;
    return after === null ? rows.reverse() : rows;
  }

  /**
   * 대화마다 상태와 지금 도는 작업 수 (마지막 회차 · 그 덧붙인 말의 답 아래 전부).
   * 상태: 맡기 전(O-2 전에 배정을 기다리던 대화, 다음 말에서 대표가 맡는다)이면 asking. 맡은 뒤에는 마지막 회차로:
   * 결재를 기다리면 waiting_approval, 끝나지 않았으면 working, 실패 · 취소면 failed, 아니면 done
   */
  private async board(
    spaceId: string,
    device: DeviceScope | null,
    chatId: string | null,
    project: string | null,
    limit = ChatUpdateQuery.BOARD,
    q: string | null = null,
    projectId: string | null = null,
  ): Promise<ChatBoardRow[]> {
    const sql = this.sql;
    const prefix = ChatRequest.TURN_PREFIX;
    const replies = Array.from({ length: ChatUpdates.APPEND_MAX }, (_, i) => `:reply:${i + 1}`);
    // 후보가 다 끝나 관리자가 고르기를 기다린다 (O4b). 고른 뒤 합치는 동안은 일하는 중
    const choosing = sql`(last.wait_reason = 'pick' AND NOT last.payload->'rivals' ? 'picked'
      AND (SELECT bool_and(k.finished_at IS NOT NULL) FROM task.tasks k WHERE k.parent_id = last.id))`;
    return await sql<ChatBoardRow[]>`
      SELECT c.*, a.name AS partner,
        CASE
          WHEN c.agent_id IS NULL THEN 'asking'
          WHEN EXISTS (SELECT 1 FROM task.approvals card WHERE card.action = ${Approval.CARD}
            AND card.target_id = c.id AND card.status = ${Approval.PENDING}) THEN 'waiting_approval'
          WHEN last.status = ${Task.WAITING} AND last.wait_reason = ${Task.WAIT_APPROVAL} THEN 'waiting_approval'
          WHEN ${choosing} THEN 'asking'
          WHEN last.status = ANY(${ChatUpdateQuery.OPEN as string[]}::text[]) THEN 'working'
          WHEN last.status = ANY(${[Task.FAILED, Task.CANCELLED]}::text[]) THEN 'failed'
          ELSE 'done' END AS state,
        -- 목록의 마지막 한 줄 (C2): 끝난 회차면 답(없으면 오류), 아니면 보낸 말, 맡기 전이면 그 말. 빈칸을 하나로, 120자
        left(regexp_replace(btrim(coalesce(nullif(last.result->>'text', ''),
          nullif(last.result->>'error', ''), last.instruction, c.pending)), '[[:space:]]+', ' ', 'g'), 120) AS last_text,
        coalesce(last.finished_at, last.created_at, c.updated_at) AS last_at,
        -- 끝난 회차가 관리자에게 물은 것 (O1): 목표 확인 · 시안 고르기 · 프로젝트로 열기(프로젝트가 없을 때만)
        CASE WHEN ${choosing} THEN ${ChatUpdateQuery.CHOOSE} WHEN last.status = ${Task.DONE} THEN left(coalesce(last.payload->'chat'->'brief'->>'summary',
          last.payload->'chat'->'drafts'->>'summary',
          CASE WHEN c.project_id IS NULL THEN last.payload->'chat'->'projectOffer'->>'summary' END), 200) END AS ask,
        -- 마지막 회차를 후보 여럿에게 맡겼는가 (O4b)
        coalesce(last.payload ? 'rivals', false) AS rivals,
        -- 마지막 회차가 나눈 일 (O1): 바로 아래 작업을 만든 차례로 6개까지
        (SELECT json_agg(json_build_object('id', k.id, 'title', k.title, 'status', k.status,
           -- 자기 사본에서 하는 일이면 그 사본 · 브랜치 · 합치기의 자리 (O4a)
           'copy', k.payload->'part'->>'id', 'merge', k.payload->'part'->>'merge',
           'branch', CASE WHEN k.payload ? 'part' THEN k.payload->'copy'->>'branch' END) ORDER BY k.created_at, k.id)
         FROM (SELECT x.id, x.title, x.status, x.payload, x.created_at FROM task.tasks x WHERE x.parent_id = last.id
           ORDER BY x.created_at, x.id LIMIT 6) k) AS kids,
        -- 대상 컴퓨터의 Moda (M2): 그 컴퓨터의 앱 러너가 2분 안에 닿았으면 on, 아니면 off. 앱 러너가 없으면 서버가 해서 null
        -- 팀원의 대화(O5a)는 서버가 하지 않으므로 앱 러너가 없어도 off
        coalesce((SELECT CASE WHEN r.last_seen_at > now() - interval '2 minutes' THEN 'on' ELSE 'off' END
         FROM task.runners r
         WHERE r.space_id = c.space_id AND r.hub_id = c.target_hub_id AND r.accepting AND cardinality(r.engines) > 0
         ORDER BY r.last_seen_at DESC LIMIT 1), CASE WHEN c.owner_id IS NOT NULL THEN 'off' END) AS computer_moda,
        (WITH RECURSIVE tree AS (
           SELECT t.id, t.status FROM task.tasks t
           WHERE t.space_id = c.space_id AND t.request_id = ANY(
             SELECT ${prefix} || c.id || ':' || c.turns || x FROM unnest(${['', ...replies]}::text[]) AS x)
           UNION ALL
           -- 하위 작업은 부모마다 색인(tasks_parent_idx)으로 찾는다. 그냥 JOIN하면 대화마다 작업 전체를 훑어 해시로 잇는다
           -- (OFFSET 0이 LATERAL을 펼치지 못하게 막는다, 2026-11-24 속도: 대화 40개에 148ms → 1ms)
           SELECT k.id, k.status FROM tree CROSS JOIN LATERAL (
             SELECT x.id, x.status FROM task.tasks x WHERE x.parent_id = tree.id OFFSET 0) k
         ) SELECT count(*) FROM tree WHERE status = ANY(${ChatUpdateQuery.OPEN as string[]}::text[])) AS active
      FROM task.chats c
      LEFT JOIN task.agents a ON a.id = c.agent_id
      LEFT JOIN task.tasks last
        ON last.space_id = c.space_id AND last.request_id = ${prefix} || c.id || ':' || c.turns
      WHERE c.space_id = ${spaceId} AND c.deleted_at IS NULL
        ${this.opened(device)}
        ${chatId === null ? sql`` : sql`AND c.id = ${chatId}`}
        ${project === null ? sql`` : sql`AND c.project = ${project}`}
        ${q === null ? sql`` : this.matching(q)}
        ${projectId === null ? sql`` : sql`AND c.project_id = ${projectId}`}
      ORDER BY c.pinned_at DESC NULLS LAST, c.updated_at DESC, c.id DESC LIMIT ${limit}`;
  }

  /** 대화 하나에서 사람이 회차마다 한 말 (최근 SAID개, 오래된 것부터). 앱이 지난 작업을 다시 열 때 */
  private async said(spaceId: string, device: DeviceScope | null, chatId: string | null) {
    if (chatId === null) return null;
    const sql = this.sql;
    const rows = await sql<{ text: string; at: Date; photos: number }[]>`
      SELECT m.instruction AS text, m.created_at AS at,
        jsonb_array_length(jsonb_path_query_array(m.payload, '$.refs[*] ? (@.image == true)')) AS photos
      FROM task.chats c JOIN task.tasks m ON m.space_id = c.space_id
        AND m.request_id LIKE ${`${ChatRequest.TURN_PREFIX}${chatId}:%`} AND m.request_id ~ ':[0-9]+$'
      WHERE c.space_id = ${spaceId} AND c.id = ${chatId} AND c.deleted_at IS NULL
        ${this.opened(device)} ${this.byPerson()}
      ORDER BY m.created_at DESC LIMIT ${ChatUpdateQuery.SAID}`;
    return rows.reverse();
  }

  /** 서버가 연 회차(고치기 · CI)가 아닌 것 */
  private byPerson() {
    return this.sql`AND coalesce(m.payload->'chat'->>'fix', 'false') <> 'true'
      AND m.payload->'chat'->>'ci' IS NULL`;
  }

  /** 그 기기가 연 대화. Moida 앱이면 그 컴퓨터를 대상으로 한 대화까지 */
  private opened(device: DeviceScope | null) {
    const sql = this.sql;
    if (device === null) return sql``;
    if (device.hubId === null) return sql`AND c.device_id = ${device.id}`;
    return sql`AND (c.device_id = ${device.id} OR c.target_hub_id = ${device.hubId})`;
  }

  /** 찾기: 제목이나 관리자가 보낸 회차의 메시지에 q가 든다 (대소문자 무시, LIKE 무늬 없이 그대로) */
  private matching(q: string) {
    const sql = this.sql;
    const needle = q.toLowerCase();
    return sql`AND (strpos(lower(c.title), ${needle}) > 0 OR EXISTS (
      SELECT 1 FROM task.tasks m
      WHERE m.space_id = c.space_id AND m.request_id LIKE ${ChatRequest.TURN_PREFIX} || c.id || ':%'
        AND m.request_id ~ ':[0-9]+$'
        ${this.byPerson()}
        AND strpos(lower(m.instruction), ${needle}) > 0))`;
  }
}
