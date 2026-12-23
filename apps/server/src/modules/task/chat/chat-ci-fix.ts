import {
  type FollowAsk,
  type FollowNotice,
  type FollowPlace,
  type FollowTurnState,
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
import { ChatHistory } from './chat-history.policy';

/**
 * PR의 CI가 떨어지면 그 PR을 연 세션에 고치는 회차를 넣는다 (O6a 2026-12-23, docs/허브.md 5w, platform ChatFollows에 등록).
 * 관리자의 세션이고 그 컴퓨터의 폴더에서 일할 때만. 회차는 관리자의 말이 아니다(payload.chat.via service):
 * CI 출력은 바깥에서 온 글이라 지시문 틀 ci-fix가 자료로 싸고, 거기 든 주소를 관리자가 준 것으로 보지 않는다
 */
export class ChatCiFix {
  private static readonly ACTION = 'chat_ci_fix';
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
  ): Promise<FollowTurnState> {
    if ((await this.placeOf(sql, spaceId, chatId)) === null) return 'gone';
    const chats = new ChatRepository(sql);
    const chat = await chats.lock(spaceId, chatId);
    const once = new Idempotency(sql, spaceId, requestId, ChatCiFix.ACTION);
    const before = await once.peek();
    if (before) return this.stateOf(sql, chat, String(before.taskId));
    const previous = await chats.previousTurns(chat, spaceId);
    if (ChatHistory.waiting(previous.at(-1)) || (await chats.busy(chat))) return 'busy';
    const { branch, checks, attempt, max } = ask;
    const prompts = await this.skills.prompts(new SystemActor(), spaceId);
    const message = prompts.fill('ci-fix', {
      branch,
      attempt: String(attempt),
      max: String(max),
      checks: ChatCiFix.quote(prompts, checks),
    });
    const names = checks.map((c) => c.name).join(' · ');
    const note = `CI 실패 고치기 ${attempt}/${max} · ${names}`.slice(0, Chat.NOTE_MAX);
    const lead = await new AgentRepository(sql).load(spaceId, chat.partnerId);
    const turn = chat.send(lead, requestId, message, previous, new Date(), { ci: true, note });
    await once.previous();
    await chats.save(chat);
    await new TaskRepository(sql).insertOnce(turn);
    await once.remember({ chatId, taskId: turn.id });
    return 'working';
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

  private async stateOf(sql: Sql, chat: Chat, taskId: string): Promise<FollowTurnState> {
    if (await new ChatRepository(sql).busy(chat)) return 'working';
    const [task] = await sql<{ status: string; settled: boolean }[]>`
      SELECT status, finished_at < now() - ${ChatCiFix.SETTLE_MS} * interval '1 millisecond' AS settled
      FROM task.tasks WHERE id = ${taskId}`;
    if (!task) return 'gone';
    if (task.status !== Task.DONE)
      return ['queued', 'running', 'waiting'].includes(task.status) ? 'working' : 'failed';
    return task.settled ? 'done' : 'working';
  }

  /** 떨어진 검사 하나씩. 출력 안의 ```가 자료 칸을 닫지 못하게 더 긴 울타리로 싼다 */
  private static quote(prompts: PromptTemplates, checks: FollowAsk['checks']): string {
    return checks
      .map(({ name, output }) => {
        const longest = Math.max(2, ...[...output.matchAll(/`+/g)].map((m) => m[0].length));
        const fence = '`'.repeat(longest + 1);
        return prompts
          .fill('ci-fix-check', { name: name.replace(/\s+/g, ' '), output, fence })
          .trim();
      })
      .join('\n\n');
  }
}
