import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ChatRequest } from '../chat/chat-request.policy';
import { ConfigScoutService } from '../config-trial/config-scout.service';
import { ConfigTrialRunService } from '../config-trial/config-trial-run.service';
import { SkillTrialService } from '../skill-draft/skill-trial.service';
import { Task } from '../task/task';
import { TaskStates } from '../task/task-states.policy';
import { GoldenRuns } from './golden.policy';
import { GoldenQuery } from './golden.query';
import { GoldenService } from './golden.service';

// 골든 과제 (Moda 2 S4a): 일이 끝날 때(task.task.changed done) — 돌린 골든 일이면 채점 일을 열고, 관리자의 대화 회차면
// 그 주의 묶음(고른 과제가 있으면)과 후보 고르기(후보가 모였으면), 설정 견주기 제안 살피기(살필 것이 있으면)를 한 번씩 연다. 스킬의 골든 비교(Moda 2 S4c)로 돌린 일 ·
// 그 채점이 정해지면(끝 · 실패 · 취소) 견주기를 판정한다 (SkillTrialService.settle, 설정 견주기 P7은 ConfigTrialRunService.settle).
// 두 번 불려도 같다
@Injectable()
export class GoldenHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['task.task.changed'];

  constructor(
    private readonly query: GoldenQuery,
    private readonly golden: GoldenService,
    private readonly trials: SkillTrialService,
    private readonly configTrials: ConfigTrialRunService,
    private readonly scout: ConfigScoutService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const taskId = event.text('taskId');
    const status = event.text('status');
    if (!TaskStates.isFinished(status) || taskId === null) return;
    const actor = new SystemActor();
    const task = await this.query.taskOf(actor, event.spaceId, taskId);
    const requestId = task?.request_id ?? '';
    if (requestId.startsWith(GoldenRuns.PREFIX)) {
      if (status === 'done') await this.golden.score(actor, event.spaceId, taskId);
      await this.trials.settle(actor, event.spaceId, requestId);
      await this.configTrials.settle(actor, event.spaceId, requestId);
      return;
    }
    if (status !== 'done') return;
    const turn = requestId.startsWith(ChatRequest.TURN_PREFIX) && /:\d+$/.test(requestId);
    if (!turn || task?.parent_id) return;
    const now = new Date();
    await this.golden.weekly(actor, event.spaceId, now);
    await this.golden.pick(actor, event.spaceId, now);
    await this.scout.scout(actor, event.spaceId, now);
  }
}
