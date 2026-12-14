import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { SkillQuery } from '../skill/skill.query';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import { TaskKinds } from '../task/task-kinds';
import { SkillReviews } from './skill-review.policy';
import { SkillReviewQuery } from './skill-review.query';
import { SkillUseQuery } from './skill-use.query';

// 역할의 성장 점검 (2026-11-28 역할마다 스킬을 키운다, SkillReviews): 역할 에이전트의 일이 끝날 때마다 점검할 때가 됐는지 보고,
// 되면 그 역할 에이전트에게 일반 작업 하나(지시문 틀 skill-review, 낮은 우선순위)를 만든다. 두 번 불려도 공간 · 역할 · 날마다 하나다
@Injectable()
export class SkillReviewHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['task.task.changed'];

  constructor(
    private readonly reviews: SkillReviewQuery,
    private readonly uses: SkillUseQuery,
    private readonly skills: SkillQuery,
    private readonly tasks: TaskService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const taskId = event.text('taskId');
    if (event.text('status') !== 'done' || taskId === null) return;
    const actor = new SystemActor();
    const spaceId = event.spaceId;
    const worker = await this.reviews.workerOf(actor, spaceId, taskId);
    // 일 종류마다 스킬을 키운다 (2026-12-14 Moda 하나: 역할 대신 종류). 에이전트 없는 일 · 바깥 일은 빼고
    const kind = worker?.role ?? null;
    if (!worker || kind === null || !TaskKinds.has(kind) || TaskKinds.AGENTLESS.includes(kind))
      return;
    const def = { key: kind, name: `${kind} 일` };
    const last = await this.reviews.last(actor, spaceId, def.key);
    const done = await this.reviews.doneSince(actor, worker.agent_id, last?.created_at ?? null);
    if (!SkillReviews.due(last, done, new Date())) return;
    const { candidates, rows } = await this.uses.forReview(actor, spaceId, def.key);
    const notes = await this.reviews.notes(actor, spaceId, worker.agent_id);
    const instruction = (await this.skills.prompts(actor, spaceId)).fill(
      'skill-review',
      SkillReviews.fields(def.name, def.key, done, candidates, rows, notes),
    );
    await this.tasks.request(
      actor,
      spaceId,
      CreateTaskInput.from({
        requestId: SkillReviews.requestId(spaceId, def.key, new Date()),
        agentId: worker.agent_id,
        title: SkillReviews.title(def.name),
        instruction,
        priority: SkillReviews.PRIORITY,
      }),
    );
  }
}
