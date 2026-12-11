import { Injectable } from '@nestjs/common';
import { Actor, Conflict, Database, EntityService, type Sql } from '../../platform';
import { Chat } from '../chat/chat';
import { ChatRepository } from '../chat/chat.repository';
import { ChatTalk } from '../chat/chat-talk';
import { ChatUpdates } from '../chat/chat-update.policy';
import { ChatWithdraw } from '../chat/chat-withdraw';
import { ProjectQuery } from '../project/project.query';
import { SkillQuery } from '../skill/skill.query';
import { ProjectRun } from './project-run';
import type { ProjectRunStartInput, ProjectRunStopInput } from './project-run.input';
import { ProjectRunRepository } from './project-run.repository';
import type { ProjectRunView } from './project-run.view';
import { ProjectRunLoop } from './project-run-loop';
import { RunCriteria } from './run-criteria.policy';

// 끝까지 모드 쓰기 (2026-12-11, 관리자만, docs/운영.md 13.7). 시작은 대화 하나를 열어 Moda가 맡고(첫 회차는 틀 project-run),
// 회차를 넘기는 것은 ChatResultService → ProjectRunLoop. 그만하기는 그 대화의 남은 일 · 기다리는 승인을 거둔다
// (카드는 가장 나은 회차로 남는다, 요청 예산과 같은 방식)
@Injectable()
export class ProjectRunService extends EntityService<ProjectRun> {
  constructor(
    db: Database,
    private readonly projects: ProjectQuery,
    private readonly skills: SkillQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): ProjectRunRepository {
    return new ProjectRunRepository(tx);
  }

  /** 시작한다. 같은 requestId는 처음 것, 그 프로젝트에 도는 것이 있으면 409 */
  async start(actor: Actor, req: ProjectRunStartInput): Promise<ProjectRunView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.projects.assertLive(actor, req.projectId);
    const prompts = await this.skills.prompts(actor, spaceId);
    const now = new Date();
    return this.transaction(async (tx) => {
      const runs = this.store(tx);
      await runs.lockProject(req.projectId);
      const sent = await runs.sent(spaceId, req.requestId);
      if (sent) {
        sent.assertSameProject(req.projectId);
        return sent.view();
      }
      if ((await runs.openOf(req.projectId)) !== null)
        throw new Conflict('이 프로젝트에 끝까지 모드가 이미 돌고 있어요').because('run_open');
      const chatRequest = `${ProjectRun.CHAT_PREFIX}${req.requestId}`;
      // 조건을 먼저 거른 뒤에 대화를 연다 (첫 메시지는 거른 조건으로 채운다)
      const criteria = RunCriteria.parse(req.done);
      const goal = req.goal.trim();
      const message = ProjectRunLoop.firstMessage(
        goal,
        criteria,
        ProjectRun.budgetOf(req),
        prompts,
      );
      const chat = Chat.open(spaceId, chatRequest, message, now, {
        project_id: req.projectId,
        goal,
      });
      await new ChatTalk(tx).open(chat, now);
      const run = ProjectRun.open(spaceId, req.projectId, chat.id, req, now);
      await runs.save(run);
      return run.view();
    });
  }

  /** 관리자가 그만한다: 대화의 도는 일 · 기다리는 승인을 거두고 대화에 한 줄 */
  async stop(actor: Actor, req: ProjectRunStopInput): Promise<ProjectRunView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const runs = this.store(tx);
      const chatId = (await runs.load(spaceId, req.id)).chatId;
      // 잠그는 순서: 대화 → 끝까지 모드 (회차를 넘기는 쪽과 같다)
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, chatId);
      const run = await runs.lock(spaceId, req.id);
      run.assertVersion(req.version);
      run.stop(now);
      await runs.save(run);
      const how = { approvals: 'pending', card: false } as const;
      await new ChatWithdraw(tx).openWork(spaceId, chatId, how, now);
      chat.note(ChatUpdates.REVIEW, '끝까지 모드: 관리자가 멈췄어요', null, chat.partnerId, now);
      await chats.save(chat);
      return run.view();
    });
  }
}
