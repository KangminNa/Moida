import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  NotFound,
  RuleViolation,
  ServiceKeyActor,
  TooManyRequests,
} from '../../platform';
import { AiLoginRepository } from '../ai/ai-login.repository';
import { SkillQuery } from '../skill/skill.query';
import { ServiceKeyRepository } from './service-key.repository';
import { ServiceQueue } from './service-queue';
import { ServiceRun } from './service-run';
import type { ServiceRunInput } from './service-run.input';
import { ServiceRunRepository } from './service-run.repository';
import type { ServiceRunView } from './service-run.view';

// 바깥 요청 (docs/바깥연결.md, 2026-12-07): 바깥 서비스가 키로 맡기고 · 읽고 · 거둔다. 요청은 큐에 쌓이고
// 키마다 만든 차례로 concurrency개씩 돈다 (ServiceQueue). 결과의 원본은 GET(ServiceRunQuery)이고 웹훅은 알림이다
@Injectable()
export class ServiceRunService extends BaseService {
  constructor(
    db: Database,
    private readonly skills: SkillQuery,
  ) {
    super(db);
  }

  /** 큐에 넣는다. 같은 requestId는 처음 요청 (본문이 다르면 409). 큐가 차면 429, 예산을 다 썼거나 API 키 엔진이 없으면 422.
   * 기다리기(waitSeconds)는 넣은 뒤 ServiceRunQuery가 한다 */
  async enqueue(actor: Actor, req: ServiceRunInput): Promise<ServiceRunView> {
    const seat = ServiceKeyActor.require(actor);
    const prompts = await this.skills.prompts(actor, seat.requireSpace());
    const id = await this.transaction(async (tx) => {
      const keys = new ServiceKeyRepository(tx);
      const key = await keys.load(seat.requireSpace(), seat.keyId);
      key.assertLive();
      const runs = new ServiceRunRepository(tx);
      await runs.lockQueue(key.id);
      const before = await runs.sent(key.id, req.requestId);
      if (before) {
        before.assertSame(req.bodyHash);
        return before.id;
      }
      const now = new Date();
      const queue = new ServiceQueue(tx);
      if ((await runs.counts(key.id)).waiting >= key.queueMax)
        throw new TooManyRequests('기다리는 요청이 가득 찼어요').because('queue_full');
      if ((await queue.spent(key.spaceId, key.id, ServiceQueue.monthOf(now))) >= key.budget)
        throw new RuleViolation(ServiceQueue.SPENT).because('budget_spent');
      if ((await new AiLoginRepository(tx).apiKeyTools(key.spaceId)).length === 0)
        throw new RuleViolation('API 키로 로그인한 엔진이 없어요').because('no_api_key_engine');
      const run = ServiceRun.open(key.spaceId, key.id, req, req.bodyHash, now);
      await runs.save(run);
      await queue.pump(key, prompts, now);
      return run.id;
    });
    return this.transaction(async (tx) => {
      const runs = new ServiceRunRepository(tx);
      const run = await this.mine(runs, seat, id, false);
      return run.view(await runs.positionOf(run));
    });
  }

  /** 거둔다: 기다리는 요청은 빠지고 도는 요청은 그 대화의 남은 일까지 멈춘다. 끝난 요청은 409 */
  async cancel(actor: Actor, id: string): Promise<ServiceRunView> {
    const seat = ServiceKeyActor.require(actor);
    const prompts = await this.skills.prompts(actor, seat.requireSpace());
    return this.transaction(async (tx) => {
      const key = await new ServiceKeyRepository(tx).load(seat.requireSpace(), seat.keyId);
      const runs = new ServiceRunRepository(tx);
      await runs.lockQueue(key.id);
      const run = await this.mine(runs, seat, id, true);
      const now = new Date();
      const queue = new ServiceQueue(tx);
      await queue.cancel(run, now);
      await queue.pump(key, prompts, now);
      return run.view();
    });
  }

  /** 웹훅을 보냈다 (시스템, ServiceWebhookHandler). 두 번 불려도 같다 */
  async noteNotified(actor: Actor, spaceId: string, runId: string): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction(async (tx) => {
      const runs = new ServiceRunRepository(tx);
      const run = await runs.lock(spaceId, runId);
      if (run.notified) return;
      run.noteNotified(new Date());
      await runs.save(run);
    });
  }

  /** 이 키의 요청 (남의 키 · 없는 요청은 404) */
  private async mine(
    runs: ServiceRunRepository,
    seat: ServiceKeyActor,
    id: string,
    lock: boolean,
  ): Promise<ServiceRun> {
    const run = await runs.ofKey(seat.keyId, id, lock);
    if (!run) throw new NotFound('없는 요청이에요');
    return run;
  }
}
