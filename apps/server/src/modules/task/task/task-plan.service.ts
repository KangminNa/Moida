import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseService, Conflict, Database, Forbidden } from '../../platform';
import { ChatRepository } from '../chat/chat.repository';
import { TaskRepository } from './task.repository';
import type { SetPlanInput } from './task-plan.input';
import { TaskPlan } from './task-plan.policy';
import { PlanSetView } from './task-plan.view';

// 맡은 일의 계획 쓰기 (MCP set_plan, 2026-11-20 큰 일은 계획 먼저). TaskService에서 나눴다 (2026-11-28, 300줄)
@Injectable()
export class TaskPlanService extends BaseService {
  constructor(db: Database) {
    super(db);
  }

  /**
   * 끝나기 전에 한 번만, 진전 없음이 이어지면 단계만 다시 (TaskPlan). 대화의 일이면 그 대화에
   * 소식(정한 것)으로도 남겨 관리자가 바로 본다. 대화 줄은 잠그지 않는다 (소식은 추가만, ChatUpdateService와 같다)
   */
  async setPlan(actor: Actor, req: SetPlanInput): Promise<PlanSetView> {
    actor.assertCan(Actor.AGENT);
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    const { spaceId, agentId, taskId } = actor;
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lock(spaceId, taskId);
      if (task.agentId !== agentId) throw new Forbidden(Actor.AGENT, '맡은 일의 계획만 정해요');
      if (!task.open) throw new Conflict('끝난 일이에요');
      const box = { set: { plan: req.plan, again: false } };
      task.declare((payload) => {
        box.set = TaskPlan.declared(payload, req.plan);
        return TaskPlan.declare(payload, req.plan);
      });
      await tasks.save(task);
      const { plan, again } = box.set;
      const chats = new ChatRepository(tx);
      const place = await chats.placeOf(taskId);
      if (place) {
        const chat = await chats.load(spaceId, place.chat_id);
        chat.note('decision', TaskPlan.note(plan, again), taskId, agentId, now);
        await chats.save(chat);
      }
      return new PlanSetView(
        plan.why ?? '',
        plan.design ?? [],
        plan.steps,
        plan.criteria,
        plan.mustNot,
        plan.facts ?? [],
        plan.guesses ?? [],
      );
    });
  }
}
