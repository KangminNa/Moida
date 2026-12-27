import {
  type ArrivalNews,
  type ArrivalTurn,
  type FollowAsk,
  type FollowNotice,
  type FollowPlace,
  type FollowReply,
  type FollowTurn,
  type FollowWork,
  Idempotency,
  NoticeKind,
  Notices,
  type Sql,
  SystemActor,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import type { PromptTemplates } from '../skill/prompt-templates';
import type { SkillQuery } from '../skill/skill.query';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { TaskNotices } from '../task-notices';
import { TodoCardRepository } from '../todo-card/todo-card.repository';
import { TodoStart } from '../todo-card/todo-start.policy';
import { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatHistory, type ChatTurnExtra } from './chat-history.policy';
import { ChatRequest } from './chat-request.policy';

/**
 * PR의 CI가 떨어지거나(O6a 2026-12-23, docs/허브.md 5w) 리뷰 의견이 달리면(O6b 2026-12-24, 5x)
 * 그 PR을 연 세션에 고치는 회차를 넣는다 (platform ChatFollows에 등록).
 * 관리자의 세션이고 그 컴퓨터의 폴더에서 일할 때만. 회차는 관리자의 말이 아니다(payload.chat.via service):
 * CI 출력과 리뷰 의견은 바깥에서 온 글이라 지시문 틀 ci-fix · review-fix가 자료로 싸고, 거기 든 주소를 관리자가 준 것으로 보지 않는다
 */
export class ChatPullFix {
  private static readonly ACTION = 'chat_ci_fix';
  private static readonly REPLY = 'chat_reply_heard';
  private static readonly ARRIVED = 'chat_arrived';
  /** 새것을 읽는 회차에 싣는 "이미 있는 카드"의 수 */
  private static readonly CARDS = 30;
  /** 회차가 끝난 뒤 검토 루프가 다음 회차를 열 틈 */
  private static readonly SETTLE_MS = 3000;

  constructor(private readonly skills: SkillQuery) {}

  async placeOf(sql: Sql, spaceId: string, chatId: string): Promise<FollowPlace | null> {
    const [at] = await sql<FollowPlace[]>`
      SELECT target_hub_id AS "hubId", coalesce(work_path, work_dir) AS dir FROM task.chats
      WHERE space_id = ${spaceId} AND id = ${chatId} AND deleted_at IS NULL AND owner_id IS NULL
        AND target_hub_id IS NOT NULL AND work_dir IS NOT NULL
        AND (workspace_id IS NULL OR work_path IS NOT NULL)`;
    return at ?? null;
  }

  async turn(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
    ask: FollowAsk,
  ): Promise<FollowTurn> {
    if ((await this.placeOf(sql, spaceId, chatId)) === null) return { state: 'gone', taskId: null };
    const once = new Idempotency(sql, spaceId, requestId, ChatPullFix.ACTION);
    return this.open(sql, spaceId, chatId, requestId, once, ask.kind, (prompts) =>
      ChatPullFix.said(prompts, ask),
    );
  }

  /**
   * 지켜보던 대화창에 상대의 새 말이 왔다 (V5b 2026-12-24, docs/허브.md 5z-3장). 세션이 그 컴퓨터를 대상으로 하면 팀 누구의 것이든.
   * 상대의 말은 싣지 않는다: Moda가 그 컴퓨터의 앱에서 읽는다 (pc_watch_read)
   */
  async heard(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
    reply: FollowReply,
  ): Promise<FollowTurn> {
    if (!(await this.targets(sql, spaceId, chatId, reply.hubId)))
      return { state: 'gone', taskId: null };
    const once = new Idempotency(sql, spaceId, requestId, ChatPullFix.REPLY);
    const [partner, app] = [oneLine(reply.partner), oneLine(reply.app)];
    return this.open(sql, spaceId, chatId, requestId, once, 'reply', (prompts) => ({
      message: prompts.fill('reply-heard', { partner, app, watch: reply.watchId }),
      note: `${partner}의 새 말 · ${app}`,
    }));
  }

  /**
   * 켜 둔 사이트에 새것이 왔다 (2026-12-27, docs/허브.md 8p장, ArrivalTurns가 부른다). 글은 싣지 않는다: Moda가 앱에서 읽는다.
   * room이 false면 오늘 할 만큼 했다. fresh는 이번에 넣은 회차인가 (같은 묶음을 다시 물으면 false)
   */
  async arrived(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
    ask: ArrivalNews & { readonly instruction: string; readonly room: boolean },
  ): Promise<ArrivalTurn & { readonly fresh: boolean }> {
    if (!(await this.targets(sql, spaceId, chatId, ask.hubId)))
      return { state: 'gone', taskId: null, fresh: false };
    const once = new Idempotency(sql, spaceId, requestId, ChatPullFix.ARRIVED);
    const known = (await once.peek()) !== null;
    if (!known && !ask.room) return { state: 'limit', taskId: null, fresh: false };
    const { count, flowId, batch, instruction, missed } = ask;
    const [name, site] = [oneLine(ask.name), oneLine(ask.site)];
    const live = await new TodoCardRepository(sql).live(chatId, ChatPullFix.CARDS);
    const cards = TodoStart.known(live);
    const about = {
      name,
      site,
      count,
      instruction,
      cards,
      flow: flowId,
      batch,
      missed: missed ? 1 : 0,
    };
    const turn = await this.open(sql, spaceId, chatId, requestId, once, 'arrive', (prompts) => ({
      message: prompts.fill('flow-arrived', about),
      note: `${name} · 새것 ${count}개`,
    }));
    return { ...turn, fresh: !known && turn.state === 'working' };
  }

  /** 대화가 살아 있고 그 컴퓨터를 대상으로 하는가 */
  private async targets(sql: Sql, spaceId: string, chatId: string, hubId: string) {
    const [here] = await sql`
      SELECT 1 FROM task.chats WHERE space_id = ${spaceId} AND id = ${chatId}
        AND deleted_at IS NULL AND target_hub_id = ${hubId}`;
    return here !== undefined;
  }

  /**
   * 고치는 회차가 작업 폴더에 남긴 커밋의 처음과 끝 (2026-12-24, 러너가 실행마다 적는 task_runs.work_from · work_to).
   * 처음은 첫 실행이 시작할 때, 끝은 검토 루프가 이어 고친 회차까지 마지막으로 끝난 실행이다. 앞 실행이 끝난 커밋과 다음 실행이
   * 시작한 커밋이 다르면(승인을 기다리는 사이 사람이 커밋함) 처음을 그 시작으로 옮긴다: 앱이 PR에 없는 커밋을 보고 사람에게 넘긴다.
   * 앱이 나눈 일을 합친 커밋도 가리지 못해 사람이 보고 올린다. 옛 앱의 러너는 적지 않는다
   */
  async workOf(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
  ): Promise<FollowWork | null> {
    const once = await new Idempotency(sql, spaceId, requestId, ChatPullFix.ACTION).peek();
    if (!once) return null;
    const round = await this.roundOf(sql, spaceId, chatId, String(once.taskId));
    const runs = round.flatMap((turn) => turn.runs);
    const to = runs.findLast((run) => run.to !== null)?.to ?? null;
    let start: string | null = null;
    let end: string | null = null;
    for (const run of runs) {
      if (run.start !== end) start = run.start;
      end = run.to ?? run.start;
    }
    return start && to ? { start, to } : null;
  }

  /** 세션에 서버의 회차 하나를 넣는다. 이미 넣었으면 그 지금 모습 */
  private async open(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
    once: Idempotency,
    pull: ChatTurnExtra['pull'],
    say: (prompts: PromptTemplates) => { message: string; note: string },
  ): Promise<FollowTurn> {
    const chats = new ChatRepository(sql);
    const chat = await chats.lock(spaceId, chatId);
    const before = await once.peek();
    if (before) return this.stateOf(sql, chat, String(before.taskId));
    const previous = await chats.previousTurns(chat, spaceId);
    if (ChatHistory.waiting(previous.at(-1)) || (await chats.busy(chat)))
      return { state: 'busy', taskId: null };
    const prompts = await this.skills.prompts(new SystemActor(), spaceId);
    const { message, note } = say(prompts);
    const lead = await new AgentRepository(sql).load(spaceId, chat.partnerId);
    const turn = chat.send(lead, requestId, message, previous, new Date(), {
      pull,
      note: note.slice(0, Chat.NOTE_MAX),
    });
    await once.previous();
    await chats.save(chat);
    await new TaskRepository(sql).insertOnce(turn);
    await once.remember({ chatId, taskId: turn.id });
    return { state: 'working', taskId: turn.id };
  }

  async tell(sql: Sql, spaceId: string, chatId: string, notice: FollowNotice): Promise<void> {
    await new Notices(sql).post({
      space_id: spaceId,
      kind: TaskNotices.CI_FOLLOW,
      severity: NoticeKind.IMMEDIATE,
      title: notice.title.slice(0, 200),
      body: notice.body.slice(0, 300),
      link: `/admin/chats/${chatId}`,
      group_key: `ci-follow:${notice.key}`,
      data: { chatId },
    });
  }

  private async stateOf(sql: Sql, chat: Chat, taskId: string): Promise<FollowTurn> {
    if (await new ChatRepository(sql).busy(chat)) return { state: 'working', taskId };
    const round = await this.roundOf(sql, chat.spaceId, chat.id, taskId);
    const [first] = round;
    if (!first) return { state: 'gone', taskId };
    if (first.status !== Task.DONE) {
      const going = ['queued', 'running', 'waiting'].includes(first.status);
      return { state: going ? 'working' : 'failed', taskId };
    }
    // 이어 고치던 회차를 사람이 멈췄으면 그 앞까지도 올리지 않는다
    if (round.some((turn) => turn.status === Task.CANCELLED)) return { state: 'failed', taskId };
    return { state: round.at(-1)?.settled ? 'done' : 'working', taskId };
  }

  /** 넣은 회차와 검토 루프가 이어 고친 회차들. 그 뒤 사람이 시킨 회차부터는 뺀다 */
  private async roundOf(
    sql: Sql,
    spaceId: string,
    chatId: string,
    taskId: string,
  ): Promise<readonly RoundTurn[]> {
    const turns = await sql<(RoundTurn & { fix: boolean })[]>`
      SELECT t.status, coalesce((t.payload->'chat'->>'fix')::boolean, false) AS fix,
        t.finished_at < now() - ${ChatPullFix.SETTLE_MS} * interval '1 millisecond' AS settled,
        (SELECT coalesce(json_agg(json_build_object('start', r.work_from, 'to', r.work_to) ORDER BY r.seq), '[]')
          FROM task.task_runs r WHERE r.task_id = t.id AND r.work_from IS NOT NULL) AS runs
      FROM task.tasks root JOIN task.chats c ON c.space_id = root.space_id AND c.id = ${chatId}
      CROSS JOIN generate_series((root.payload->'chat'->>'turn')::int, c.turns) AS n(turn)
      JOIN task.tasks t ON t.space_id = root.space_id
        AND t.request_id = ${`${ChatRequest.TURN_PREFIX}${chatId}:`} || n.turn
      WHERE root.space_id = ${spaceId} AND root.id = ${taskId} ORDER BY n.turn`;
    const next = turns.findIndex((turn, i) => i > 0 && !turn.fix);
    return next < 0 ? turns : turns.slice(0, next);
  }

  /** 회차의 지시문과 화면에 보일 한 줄 */
  private static said(prompts: PromptTemplates, ask: FollowAsk): { message: string; note: string } {
    const about = { branch: ask.branch, attempt: String(ask.attempt), max: String(ask.max) };
    if (ask.kind === 'ci') {
      const checks = ask.checks.map(({ name, output }) =>
        prompts
          .fill('ci-fix-check', { name: oneLine(name), output, fence: fenceFor(output) })
          .trim(),
      );
      const names = ask.checks.map((c) => c.name).join(' · ');
      return {
        message: prompts.fill('ci-fix', { ...about, checks: checks.join('\n\n') }),
        note: `CI 실패 고치기 ${ask.attempt}/${ask.max} · ${names}`,
      };
    }
    const opinions = ask.opinions.map(({ id, at, talk }) =>
      prompts.fill('review-fix-item', { id, at: oneLine(at), talk, fence: fenceFor(talk) }).trim(),
    );
    return {
      message: prompts.fill('review-fix', { ...about, opinions: opinions.join('\n\n') }),
      note: `리뷰 의견 ${ask.opinions.length}개 반영하기`,
    };
  }
}

/** 회차 하나의 끝과, 실행마다 작업 폴더에서 시작하고 끝낸 커밋 (차례대로) */
interface RoundTurn {
  readonly status: string;
  readonly settled: boolean;
  readonly runs: readonly { readonly start: string; readonly to: string | null }[];
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ');

/** 글 안의 ```가 자료 칸을 닫지 못하게 더 긴 울타리 */
function fenceFor(text: string): string {
  return '`'.repeat(Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
}
