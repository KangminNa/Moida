import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  Idempotency,
  NotFound,
  RuleViolation,
} from '../../platform';
import { LoopQuery } from '../loop/loop.query';
import { Golden } from './golden';
import type { AddGoldenInput, GoldenStatusInput, ProposeGoldenInput } from './golden.input';
import { GoldenRepository } from './golden.repository';

// 골든 질문 쓰기 (docs/검색.md 6.2 · 13c).
// 관리자: 쓰면 바로 고른 것(active), 고른 것은 공간에 ACTIVE_MAX까지 (넘으면 422 goldens_full).
// 제안 일(MCP propose_golden): 그 루프 일의 작업 토큰만, 후보로 일마다 PER_RUN개까지 (넘으면 422 golden_limit)
@Injectable()
export class GoldenService extends BaseService {
  private static readonly ADD = 'search_golden_add';

  constructor(
    db: Database,
    private readonly loops: LoopQuery,
  ) {
    super(db);
  }

  add(actor: Actor, req: AddGoldenInput): Promise<Golden> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const store = new GoldenRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, GoldenService.ADD);
      const before = await once.previous();
      if (before) return store.load(spaceId, String(before.goldenId));
      await GoldenService.assertCards(store, spaceId, [...req.must, ...req.mustNot]);
      await GoldenService.assertRoom(store, spaceId);
      const golden = Golden.open(
        {
          spaceId,
          q: req.q,
          must: req.must,
          mustNot: req.mustNot,
          createdBy: 'owner',
          taskId: null,
        },
        new Date(),
      );
      await store.save(golden);
      await once.remember({ goldenId: golden.id });
      return golden;
    });
  }

  async proposeByAgent(actor: Actor, req: ProposeGoldenInput): Promise<Golden> {
    const taskId = actor.runTask();
    if (taskId === null || !actor.mayRead(req.runId))
      throw new Forbidden('run', '이 제안 일의 작업 토큰이 아니에요');
    const spaceId = await this.loops.tuneSpace(actor, req.runId);
    return this.transaction(async (tx) => {
      const store = new GoldenRepository(tx);
      if ((await store.countByTask(spaceId, taskId)) >= Golden.PER_RUN)
        throw new RuleViolation(`골든 후보는 일마다 ${Golden.PER_RUN}개까지예요`).because(
          'golden_limit',
        );
      await GoldenService.assertCards(store, spaceId, [...req.must, ...req.mustNot]);
      const golden = Golden.open(
        { spaceId, q: req.q, must: req.must, mustNot: req.mustNot, createdBy: 'ai', taskId },
        new Date(),
      );
      await store.save(golden);
      return golden;
    });
  }

  setStatus(actor: Actor, req: GoldenStatusInput): Promise<Golden> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const store = new GoldenRepository(tx);
      const golden = await store.lock(spaceId, req.id);
      golden.assertVersion(req.version);
      const wasActive = golden.activating;
      golden.setStatus(req.status);
      if (golden.activating && !wasActive) await GoldenService.assertRoom(store, spaceId);
      await store.save(golden);
      return golden;
    });
  }

  private static async assertCards(
    store: GoldenRepository,
    spaceId: string,
    ids: readonly string[],
  ): Promise<void> {
    const missing = await store.missingCards(spaceId, ids);
    if (missing.length > 0) throw new NotFound(`없는 카드예요: ${missing.slice(0, 3).join(', ')}`);
  }

  private static async assertRoom(store: GoldenRepository, spaceId: string): Promise<void> {
    if ((await store.activeCount(spaceId)) >= Golden.ACTIVE_MAX)
      throw new RuleViolation(`고른 골든 질문은 ${Golden.ACTIVE_MAX}개까지예요`).because(
        'goldens_full',
      );
  }
}
