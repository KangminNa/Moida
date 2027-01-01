import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseQuery,
  Database,
  Forbidden,
  LeasedWork,
  NotFound,
  RuleViolation,
} from '../../platform';
import { chats, sources, taskRuns, tasks } from '../task.schema';
import type { OutputRow, TaskEventRow, TaskRow, TaskRunRow } from '../task.tables';
import { MaterialReachQuery } from './material-reach.query';
import { RunLineage } from './run-lineage.policy';
import { Task } from './task';
import type { ListTasksInput, TaskIdInput } from './task.input';
import {
  TaskDetailView,
  TaskEventView,
  TaskOutputView,
  TaskPageView,
  TaskRunView,
  TaskView,
} from './task.view';
import { TaskRunRepository } from './task-run.repository';
import { TaskSignin } from './task-signin';

/** 러너가 돌린 일과 그 대화 (session 모듈이 Moda 세션을 넣을 때, S1c) */
export type RanTask = Pick<TaskRow, 'id'> & { chat_id: string | null };

// 작업 읽기. 목록과 상세는 주인만. mcp 모듈은 작업 토큰이 아직 살아 있는지 여기에 묻는다.
@Injectable()
export class TaskQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly reach: MaterialReachQuery,
  ) {
    super(db);
  }

  private static readonly PAGE = 30;
  /** 상세 화면에 보내는 실행 기록. 최근 것부터 이만큼 */
  private static readonly EVENTS = 500;
  /** 목록 카드에 보이는 마지막 기록의 길이 */
  private static readonly LAST_EVENT = 200;
  /** 깨어난 팀장에게 보이는 하위 작업의 최근 진행 기록 (줄 수 · 한 줄 길이, 2026-11-20) */
  private static readonly PROGRESS_LINES = 3;
  private static readonly PROGRESS_TEXT = 300;

  /** 진행 중 작업의 임대가 가장 먼저 끝나는 때. 없으면 null (에이전트의 LeaseJob이 그때 깬다) */
  async nextLeaseEnd(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<TaskRow, 'lease_until'>[]>`
      SELECT min(lease_until) AS lease_until FROM task.tasks WHERE status = ${Task.RUNNING}`;
    return row?.lease_until ?? null;
  }

  /** 기다리는 기한이 지난 위 작업 (팀원 기다리기, 마감 작업이 하나씩 잠가 깨운다) */
  async overdueWaits(actor: Actor, now: Date): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<Pick<TaskRow, 'id'>[]>`
      SELECT id FROM task.tasks
      WHERE wait_until <= ${now} AND status = ${Task.WAITING} AND wait_reason = ${Task.WAIT_SUBTASKS}
      ORDER BY wait_until LIMIT 50`;
    return rows.map((r) => r.id);
  }

  /** 가장 이른 기다리는 기한. 없으면 null (작업이 바뀌는 신호로 다시 잰다) */
  async nextWaitEnd(actor: Actor): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<Pick<TaskRow, 'wait_until'>[]>`
      SELECT min(wait_until) AS wait_until FROM task.tasks WHERE wait_until IS NOT NULL`;
    return row?.wait_until ?? null;
  }

  async list(actor: Actor, req: ListTasksInput): Promise<TaskPageView> {
    actor.assertOwner();
    const rows = await this.sql<(TaskRow & { last_event: string | null })[]>`
      SELECT t.*, e.body AS last_event FROM task.tasks t
      LEFT JOIN LATERAL (
        SELECT left(body, ${TaskQuery.LAST_EVENT}) AS body FROM task.task_events
        WHERE task_id = t.id AND body <> '' ORDER BY id DESC LIMIT 1
      ) e ON true
      WHERE t.space_id = ${actor.spaceId}
        AND t.deleted_at IS ${req.trash ? this.sql`NOT NULL` : this.sql`NULL`}
        ${req.status === null ? this.sql`` : this.sql`AND t.status = ${req.status}`}
        ${req.cursor === null ? this.sql`` : this.sql`AND t.id < ${req.cursor}`}
      ORDER BY t.id DESC
      LIMIT ${TaskQuery.PAGE + 1}`;
    const { items, next } = this.pageOf(rows, TaskQuery.PAGE, (last) => last.id);
    return new TaskPageView(
      items.map((r) => new TaskView(r, r.last_event)),
      next,
    );
  }

  async get(actor: Actor, req: TaskIdInput): Promise<TaskDetailView> {
    actor.assertOwner();
    const row = await this.row(tasks, { space_id: actor.requireSpace(), id: req.id });
    if (!row) throw new NotFound('작업을 찾을 수 없어요');
    const events = await this.sql<TaskEventRow[]>`
      SELECT * FROM (
        SELECT * FROM task.task_events WHERE task_id = ${req.id} ORDER BY id DESC LIMIT ${TaskQuery.EVENTS}
      ) e ORDER BY id`;
    const children = await this.rows(tasks, { parent_id: req.id }, { order: ['id'] });
    const runs = await this.rows(taskRuns, { task_id: req.id }, { order: ['seq'] });
    const made = await this.sql<(OutputRow & { run_seq: number })[]>`
      SELECT o.*, r.seq AS run_seq FROM task.outputs o JOIN task.task_runs r ON r.id = o.run_id
      WHERE o.task_id = ${req.id} AND o.deleted_at IS NULL ORDER BY o.id`;
    // 찾은 것 (Moda 2 찾기): 이 일의 검색어 · 읽은 페이지
    const found = await this.rows(sources, { task_id: req.id }, { order: ['created_at', 'id'] });
    return new TaskDetailView(
      row,
      TaskSignin.shownOf(row.kind, row.payload),
      events.map((e) => new TaskEventView(e)),
      children.map((c) => new TaskView(c)),
      runs.map((r) => new TaskRunView(r)),
      made.map((o) => new TaskOutputView(o, o.run_seq)),
      found,
    );
  }

  /**
   * 이 러너가 지금 임대를 쥐고 도는 작업의 이번 실행 (결과물 올리기 표를 줄 때, output 묶음이 묻는다).
   * 진행 중이 아니거나 · 다른 러너의 것이거나 · 임대가 끝났거나 · 앞 실행(runId)이면 RuleViolation. 잠그지 않고 읽는다:
   * 표는 허락일 뿐이고, 그사이 취소돼도 받은 파일이 취소된 작업의 결과물로 남을 뿐이다
   */
  async heldRun(actor: Actor, taskId: string, runId: string | null): Promise<TaskRunRow> {
    await this.heldTask(actor, taskId);
    return this.runOf(actor, taskId, runId);
  }

  /**
   * 결과물을 받을 실행 (begin_download): 임대를 쥔 이번 실행이고, 그 결과물이 이 일의 참조 · 같은 대화의 것이어야 한다. heldRun처럼 잠그지 않고 읽는다
   */
  async heldMaterial(actor: Actor, taskId: string, outputId: string): Promise<TaskRunRow> {
    const task = await this.heldTask(actor, taskId);
    // 대화 · 위임으로 넣은 참조 결과물은 어느 일이든 받는다 (2026-11-15 B).
    // 사이트 일(browse)은 같은 대화(맨 위 작업이 같은 작업 나무)의 결과물도 받는다: 승인 뒤 파일 올리기 (2026-11-30)
    if (
      !task.refs.outputs.includes(outputId) &&
      !(await this.reach.said(taskId, outputId)) &&
      (!task.is(Task.BROWSE) || !(await this.reach.sameTree(actor, taskId, outputId)))
    )
      throw new RuleViolation('참조도, 같은 대화의 결과물도 아니에요');
    return this.runOf(actor, taskId);
  }

  /** 맡기는 에이전트의 이 일: 참조(이 화면으로 대상 채우기, B3) · 깊이 · 설계(2026-12-08 설계 먼저)를 본다. 작업 토큰만 */
  async delegatorOf(actor: Actor): Promise<Pick<TaskRow, 'depth' | 'kind' | 'payload'>> {
    const agent = AgentActor.require(actor);
    const row = await this.row(tasks, { space_id: agent.spaceId, id: agent.taskId });
    if (!row) throw new NotFound('작업을 찾을 수 없어요');
    return row;
  }

  /**
   * 기능 패키지가 묻는 임대 확인 (platform의 Leases에 등록한다): 이 러너가 지금 쥔 작업의 id · 종류 · 입력 · 대상 · 지시.
   * 진행 중이 아니거나 · 다른 러너의 것이거나 · 임대가 끝났으면 RuleViolation. 입력은 상세와 같이 보인 모양만
   */
  async leasedWork(actor: Actor, taskId: string): Promise<LeasedWork> {
    actor.assertCan(Actor.RUN);
    if (!actor.id || !actor.spaceId) throw new Forbidden(Actor.RUN);
    const row = await this.row(tasks, { space_id: actor.spaceId, id: taskId });
    if (!row) throw new NotFound('작업을 찾을 수 없어요');
    Task.restore(row).assertHeldBy(actor.id, new Date());
    const payload = TaskSignin.shownOf(row.kind, row.payload);
    return new LeasedWork(
      row.id,
      row.kind,
      payload,
      row.target_kind,
      row.target_id,
      row.base_version,
      row.instruction,
      await this.ownerText(actor, row.id),
    );
  }

  /**
   * 관리자가 쓴 지시: 위임된 일이면 맨 위 일(관리자가 맡긴 일)의 제목과 지시. 하위 일의 지시는 AI가 썼다.
   * 맨 위 일이 목표 실행의 회차 작업이면 실행의 지시: 회차 작업의 지시에는 앞 회차의 보고(AI가 쓴 글)가 실린다.
   * 관리자가 그 일이 도는 동안 이어서 한 말(ChatSays)도 관리자의 글이다. 기기가 보낸 말은 넣지 않는다.
   * 맨 위 일이 기기(MCP ask_agent)가 보낸 대화 · 바깥 요청의 대화의 회차면 비어 있다: 관리자가 쓴 글이 아니다.
   * read_url의 기준(WebQuery)과 기능 패키지의 믿는 주소(LeasedWork.ownerText, browser-tabs의 로그인 카드)가 쓴다
   */
  async ownerText(actor: Actor, taskId: string): Promise<string> {
    if (!actor.spaceId) throw new Forbidden(Actor.RUN);
    const spaceId = actor.spaceId;
    const [root] = await this.sql<{ text: string }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, title, instruction, payload, 0 AS step FROM task.tasks
        WHERE space_id = ${spaceId} AND id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, t.title, t.instruction, t.payload, up.step + 1 FROM task.tasks t
        JOIN up ON t.id = up.parent_id AND t.space_id = ${spaceId}
        WHERE up.step < 10
      )
      SELECT CASE WHEN up.payload -> 'chat' ->> 'via' IN ('device', 'service') THEN ''
                  ELSE up.title || E'\n' || up.instruction END
        || coalesce((SELECT E'\n' || string_agg(u.text, E'\n' ORDER BY u.n) FROM task.chat_updates u
          WHERE u.task_id = up.id AND u.kind = 'appended' AND u.data ? 'hear' AND u.data->>'device' IS NULL), '') AS text
      FROM up
      WHERE up.parent_id IS NULL ORDER BY up.step DESC LIMIT 1`;
    return root?.text ?? '';
  }

  /**
   * 이 러너가 돌린 일과 그 대화 (Moda 세션 넣기, S1c 2026-12-16): session 모듈이 묻는다. 임대가 끝났어도 된다
   * (러너는 실행이 끝난 뒤 세션 파일을 넣는다). 이 러너의 실행 기록이 없으면 RuleViolation,
   * 세션 파일을 남기지 않는 일(브라우저 · 샌드박스, RunLineage.keeps)이면 RuleViolation
   */
  async ranBy(actor: Actor, taskId: string): Promise<RanTask> {
    actor.assertCan(Actor.RUN);
    if (actor.kind !== 'device' || !actor.id || !actor.spaceId) throw new Forbidden(Actor.RUN);
    const row = await this.row(tasks, { space_id: actor.spaceId, id: taskId });
    if (!row) throw new NotFound('작업을 찾을 수 없어요');
    if (!RunLineage.keeps(row.kind)) throw new RuleViolation('세션을 남기지 않는 일이에요');
    await this.runOf(actor, taskId);
    const chatId = await this.rootChat(actor.spaceId, taskId);
    return { id: row.id, chat_id: chatId };
  }

  /**
   * 작업 토큰이 도는 일의 맨 위 대화 (context 계획 C2 2026-12-21): session 모듈이 Moda가 고른 것 · 읽은 것을
   * 대화에 묶어 남길 때 묻는다. 대화에서 온 일이 아니면 null. 작업 토큰이 아니면 403
   */
  async chatOfRun(actor: Actor): Promise<string | null> {
    const agent = AgentActor.require(actor);
    return this.rootChat(agent.spaceId, agent.taskId);
  }

  private async rootChat(spaceId: string, taskId: string): Promise<string | null> {
    const [root] = await this.sql<{ chat_id: string | null }[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, 0 AS step FROM task.tasks WHERE space_id = ${spaceId} AND id = ${taskId}
        UNION ALL
        SELECT t.id, t.parent_id, up.step + 1 FROM task.tasks t JOIN up ON t.id = up.parent_id
        WHERE up.step < 10
      )
      SELECT root.payload->'chat'->>'chatId' AS chat_id FROM task.tasks root
      WHERE root.id = (SELECT id FROM up ORDER BY step DESC LIMIT 1)`;
    return root?.chat_id ?? null;
  }

  /**
   * 대화에서 사람이 한 말들과 그 사람 (되풀이된 지적, docs/세션.md 12장): session 모듈이 묻는다. 회차와 덧붙인 말만,
   * 기기 · 바깥이 보낸 말과 검토 루프가 되돌린 지시(AI가 쓴 글)는 빼고, 말한 차례로
   */
  async ownerWords(
    spaceId: string,
    chatId: string,
  ): Promise<{ ownerId: string | null; words: string[] } | null> {
    const chat = await this.row(chats, { space_id: spaceId, id: chatId });
    if (!chat) return null;
    const rows = await this.sql<{ text: string }[]>`
      SELECT instruction AS text FROM task.tasks
       WHERE space_id = ${spaceId} AND payload->'chat'->>'chatId' = ${chatId}
         AND request_id LIKE ${`chat:${chatId}:%`} AND request_id !~ ':(review|accept)$'
         AND payload->'chat'->>'via' IS NULL AND payload->'chat'->>'fix' IS NULL
       ORDER BY created_at, id`;
    return { ownerId: chat.owner_id, words: rows.map((r) => r.text) };
  }

  /** 대화마다 그 사람 (관리자는 null). 다른 세션에서 끝난 일(docs/세션.md 13c장)이 같은 사람의 것만 견줄 때 묻는다 */
  async chatOwners(
    spaceId: string,
    chatIds: readonly string[],
  ): Promise<ReadonlyMap<string, string | null>> {
    if (chatIds.length === 0) return new Map();
    const rows = await this.sql<{ id: string; owner_id: string | null }[]>`
      SELECT id, owner_id FROM task.chats WHERE space_id = ${spaceId} AND id = ANY(${chatIds}::uuid[])`;
    return new Map(rows.map((r) => [r.id, r.owner_id]));
  }

  /** 이 러너가 임대를 쥔 작업. 진행 중이 아니거나 · 다른 러너의 것이거나 · 임대가 끝났으면 RuleViolation */
  private async heldTask(actor: Actor, taskId: string): Promise<Task> {
    actor.assertCan(Actor.RUN);
    if (!actor.id || !actor.spaceId) throw new Forbidden(Actor.RUN);
    const row = await this.row(tasks, { space_id: actor.spaceId, id: taskId });
    if (!row) throw new NotFound('작업을 찾을 수 없어요');
    const task = Task.restore(row);
    task.assertHeldBy(actor.id, new Date());
    return task;
  }

  /** 이 러너의 마지막 실행 (heldTask 뒤에 부른다). 어느 실행인지(runId) 알린 러너면 그 실행이 마지막이어야 한다 */
  private async runOf(
    actor: Actor,
    taskId: string,
    runId: string | null = null,
  ): Promise<TaskRunRow> {
    const run = await this.row(
      taskRuns,
      { task_id: taskId, runner_id: actor.id ?? '' },
      { order: ['seq desc'], limit: 1 },
    );
    if (!run) throw new RuleViolation('이 러너의 실행 기록이 없는 작업이에요');
    if (runId !== null && run.id !== runId) throw TaskRunRepository.over();
    return run;
  }

  /**
   * 하위 작업마다 최근 진행 기록 (에이전트 기다리기, 2026-11-20): 마지막 PROGRESS_LINES줄, 오래된 것부터.
   * 깨어난 위 작업이 끝나지 않은 일이 어디까지 됐는지 보고 나눠 맡긴다
   */
  async progressOf(
    actor: Actor,
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const spaceId = actor.requireSpace();
    const lines = new Map<string, string[]>();
    if (taskIds.length === 0) return lines;
    const rows = await this.sql<{ task_id: string; body: string }[]>`
      SELECT task_id, left(body, ${TaskQuery.PROGRESS_TEXT}) AS body FROM (
        SELECT e.task_id, e.body, e.id, row_number() OVER (PARTITION BY e.task_id ORDER BY e.id DESC) AS n
        FROM task.task_events e JOIN task.tasks t ON t.id = e.task_id
        WHERE t.space_id = ${spaceId} AND e.task_id = ANY(${taskIds as string[]}::uuid[]) AND e.body <> ''
      ) recent
      WHERE n <= ${TaskQuery.PROGRESS_LINES}
      ORDER BY task_id, id`;
    for (const r of rows) lines.set(r.task_id, [...(lines.get(r.task_id) ?? []), r.body]);
    return lines;
  }

  /**
   * 이 작업 토큰이 아직 쓸 수 있는가. 작업이 진행 중이거나 결재를 기다리고, 임대가 살아 있어야 한다.
   * 결재를 기다리는 동안은 임대가 남은 만큼만 (응답을 놓친 request_approval을 다시 보낼 수 있게).
   * 같은 일을 다시 빌려 줬으면 앞 실행의 토큰은 죽는다: 꺼지기 전의 AI가 새 실행의 일에 승인을 올리거나 일을 나누지 못하게
   */
  async isLive(actor: Actor): Promise<boolean> {
    if (!(actor instanceof AgentActor)) return false;
    const { taskId, agentId, runId } = actor;
    const [row] = await this.sql`
      SELECT 1 FROM task.tasks t
      WHERE t.id = ${taskId} AND t.agent_id = ${agentId}
        AND t.status IN (${Task.RUNNING}, ${Task.WAITING}) AND t.lease_until > now()
        AND (${runId}::uuid IS NULL OR ${runId}::uuid = (
          SELECT r.id FROM task.task_runs r WHERE r.task_id = t.id ORDER BY r.seq DESC LIMIT 1))`;
    return row !== undefined;
  }
}
