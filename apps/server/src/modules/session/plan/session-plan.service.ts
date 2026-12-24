import { Injectable } from '@nestjs/common';
import { type Actor, AgentActor, BaseService, Database, DeviceActor } from '../../platform';
import { TaskQuery } from '../../task';
import type { SessionReadInput } from '../read/session-read.input';
import { SessionReadQuery } from '../read/session-read.query';
import type { SessionLinesView } from '../read/session-read.view';
import type { SessionCardsInput } from './session-cards.input';
import { SessionCardsQuery } from './session-cards.query';
import type { SessionCardsView } from './session-cards.view';
import { SessionChooseQuery } from './session-choose.query';
import { SessionPlan } from './session-plan';
import type { SessionPlanInput } from './session-plan.input';
import { SessionPlanQuery } from './session-plan.query';
import { SessionPlanRepository } from './session-plan.repository';
import type { SessionPlanView } from './session-plan.view';

// context 계획 C2의 기록 (docs/세션.md 10장). 고르기 · 읽기는 Query가 트랜잭션 밖에서 하고, 작업 토큰(Moda)일 때만
// 짧은 트랜잭션에서 무엇을 골랐는지 · 읽었는지를 남긴다. 대화는 입력이 아니라 작업 토큰의 맨 위 일에서 (TaskQuery.chatOfRun).
// 사람의 AI 도구(memory 기기)는 앱이 그 도구의 세션(client_session, F1)을 넘겼을 때만 남긴다. 주인의 화면은 남기지 않는다
@Injectable()
export class SessionPlanService extends BaseService {
  constructor(
    db: Database,
    private readonly plans: SessionPlanQuery,
    private readonly chooses: SessionChooseQuery,
    private readonly cardList: SessionCardsQuery,
    private readonly reads: SessionReadQuery,
    private readonly tasks: TaskQuery,
  ) {
    super(db);
  }

  async plan(actor: Actor, req: SessionPlanInput): Promise<SessionPlanView> {
    const started = Date.now();
    // 대화의 고치기(C4a)는 작업 토큰의 맨 위 대화에서. 사람의 AI 도구 · 주인 화면은 입력의 pins만
    const who = actor instanceof AgentActor ? await this.whoOf(actor) : null;
    const chatId = who?.chatId ?? null;
    const view = req.chosen
      ? await this.chooses.plan(actor, req, req.chosen, chatId)
      : await this.plans.plan(actor, req, chatId);
    const by = who ?? SessionPlanService.clientOf(actor, req);
    if (!by) return view;
    const answer = view.toJSON();
    const plan = SessionPlan.open(
      by,
      { request: req.request, reading: req.reading },
      { signals: { ...answer.signals, pack: answer.pack }, picks: answer.picks },
      Date.now() - started,
      new Date(),
    );
    await this.transaction((tx) => new SessionPlanRepository(tx).add(plan));
    return view.recorded(plan.id);
  }

  /** session_cards (C5a): 빠른 모델이 볼 카드. 고른 결과만 session_plan이 남기고 카드 읽기는 남기지 않는다 */
  async cards(actor: Actor, req: SessionCardsInput): Promise<SessionCardsView> {
    const who = actor instanceof AgentActor ? await this.whoOf(actor) : null;
    return this.cardList.cards(actor, req, who?.chatId ?? null);
  }

  /** session_read: 작업 토큰이면 읽은 구간을 한 줄 남긴다 */
  async read(actor: Actor, req: SessionReadInput): Promise<SessionLinesView> {
    const view = await this.reads.read(actor, req);
    if (!(actor instanceof AgentActor)) return view;
    const use = SessionPlan.readUse(await this.whoOf(actor), req.sessionId, view.span, new Date());
    if (use) await this.transaction((tx) => new SessionPlanRepository(tx).addUse(use));
    return view;
  }

  /** 앱이 사람의 도구에 붙이려고 부른 계획 (F1): 기기와 그 도구의 세션 */
  private static clientOf(actor: Actor, req: SessionPlanInput) {
    if (!(actor instanceof DeviceActor) || !req.client || !actor.id) return null;
    return {
      spaceId: actor.requireSpace(),
      deviceId: actor.id,
      client: req.client.toString(),
    };
  }

  private async whoOf(actor: AgentActor) {
    const agent = AgentActor.require(actor);
    return {
      spaceId: agent.spaceId,
      taskId: agent.taskId,
      chatId: await this.tasks.chatOfRun(actor),
    };
  }
}
