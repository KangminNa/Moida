import {
  type FollowAsk,
  type FollowNotice,
  type FollowPlace,
  type FollowReply,
  type FollowTurn,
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
import { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatHistory, type ChatTurnExtra } from './chat-history.policy';

/**
 * PR의 CI가 떨어지거나(O6a 2026-12-23, docs/허브.md 5w) 리뷰 의견이 달리면(O6b 2026-12-24, 5x)
 * 그 PR을 연 세션에 고치는 회차를 넣는다 (platform ChatFollows에 등록).
 * 관리자의 세션이고 그 컴퓨터의 폴더에서 일할 때만. 회차는 관리자의 말이 아니다(payload.chat.via service):
 * CI 출력과 리뷰 의견은 바깥에서 온 글이라 지시문 틀 ci-fix · review-fix가 자료로 싸고, 거기 든 주소를 관리자가 준 것으로 보지 않는다
 */
export class ChatPullFix {
  private static readonly ACTION = 'chat_ci_fix';
  private static readonly REPLY = 'chat_reply_heard';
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
    const [here] = await sql`
      SELECT 1 FROM task.chats WHERE space_id = ${spaceId} AND id = ${chatId}
        AND deleted_at IS NULL AND target_hub_id = ${reply.hubId}`;
    if (!here) return { state: 'gone', taskId: null };
    const once = new Idempotency(sql, spaceId, requestId, ChatPullFix.REPLY);
    const [partner, app] = [oneLine(reply.partner), oneLine(reply.app)];
    return this.open(sql, spaceId, chatId, requestId, once, 'reply', (prompts) => ({
      message: prompts.fill('reply-heard', { partner, app, watch: reply.watchId }),
      note: `${partner}의 새 말 · ${app}`,
    }));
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
    const [task] = await sql<{ status: string; settled: boolean }[]>`
      SELECT status, finished_at < now() - ${ChatPullFix.SETTLE_MS} * interval '1 millisecond' AS settled
      FROM task.tasks WHERE id = ${taskId}`;
    if (!task) return { state: 'gone', taskId };
    if (task.status !== Task.DONE) {
      const going = ['queued', 'running', 'waiting'].includes(task.status);
      return { state: going ? 'working' : 'failed', taskId };
    }
    return { state: task.settled ? 'done' : 'working', taskId };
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

const oneLine = (text: string): string => text.replace(/\s+/g, ' ');

/** 글 안의 ```가 자료 칸을 닫지 못하게 더 긴 울타리 */
function fenceFor(text: string): string {
  return '`'.repeat(Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
}
