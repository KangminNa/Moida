import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  RuleViolation,
  type Sql,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Chat } from '../chat/chat';
import { ChatRepository } from '../chat/chat.repository';
import { ChatTalk } from '../chat/chat-talk';
import { ChatUpdates } from '../chat/chat-update.policy';
import { ChatWithdraw } from '../chat/chat-withdraw';
import { ProjectQuery } from '../project/project.query';
import { SkillQuery } from '../skill/skill.query';
import { TaskRepository } from '../task/task.repository';
import { ProjectRun } from './project-run';
import type {
  ProjectRunProposeInput,
  ProjectRunStartInput,
  ProjectRunStopInput,
} from './project-run.input';
import { ProjectRunRepository } from './project-run.repository';
import { type ProjectRunView, RunOfferedView } from './project-run.view';
import { ProjectRunLoop } from './project-run-loop';
import { RunCriteria } from './run-criteria.policy';
import { RunOffer } from './run-offer.policy';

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
      RunCriteria.assertCommands(criteria, await runs.commandsOf(req.projectId));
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

  /**
   * 대표가 끝까지 모드를 제안한다 (MCP project_run_propose, R3): 조건 · 예산을 시작과 같이 거른 뒤 회차에 카드로 적는다.
   * 시작은 관리자가 카드에서 누를 때 (start). 프로젝트가 있는 대화의 대표 회차만, 그 프로젝트에 도는 것이 있으면 409
   */
  async propose(actor: Actor, req: ProjectRunProposeInput): Promise<RunOfferedView> {
    const { spaceId, id: agentId, taskId } = AgentActor.require(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lockById(taskId);
      const lead = await new AgentRepository(tx).findLead(spaceId);
      if (task?.spaceId !== spaceId || task.agentId !== agentId || lead?.id !== agentId)
        throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 끝까지 모드를 제안해요');
      if (!task.open) throw new Conflict('끝난 회차예요');
      const chats = new ChatRepository(tx);
      const place = await chats.placeOf(taskId);
      if (!place)
        throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 끝까지 모드를 제안해요');
      const chat = await chats.load(spaceId, place.chat_id);
      const projectId = chat.projectId;
      if (projectId === null)
        throw new RuleViolation('프로젝트가 없는 대화예요. 먼저 project_offer로 프로젝트를 열어요');
      const runs = this.store(tx);
      if ((await runs.openOf(projectId)) !== null)
        throw new Conflict('이 프로젝트에 끝까지 모드가 이미 돌고 있어요').because('run_open');
      const done = RunCriteria.parse(req.done);
      RunCriteria.assertCommands(done, await runs.commandsOf(projectId));
      if (!req.goal || req.goal.length > ProjectRun.GOAL_MAX)
        throw new RuleViolation(`목표는 1~${ProjectRun.GOAL_MAX}자예요`).because('goal');
      const offer = { summary: req.goal, done, budget: ProjectRun.budgetOf(req) };
      task.declare((p) => RunOffer.declare(p, offer));
      await tasks.save(task);
      chat.note('question', RunOffer.news(offer), taskId, agentId, now);
      await chats.save(chat);
      return new RunOfferedView(done.length);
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
