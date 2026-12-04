import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Conflict, Database, RuleViolation } from '../../platform';
import type { LoopRunKind } from '../search.tables';
import type { RunNowInput } from './loop.input';
import { LoopQuery } from './loop.query';
import { LoopRunView } from './loop.view';
import { type JudgeBatchLine, LoopRun } from './loop-run';
import { LoopRunRepository } from './loop-run.repository';

// 루프 일 쓰기 (docs/검색.md 6장 · 13c): 하루 한 번 열고(LoopJob), 끝을 적는다. 관리자는 "지금 돌리기"로 오늘 것을 먼저 연다.
// 같은 날 같은 종류는 하나 (지금 돌리기에서 이미 있으면 409 already_ran)
@Injectable()
export class LoopService extends BaseService {
  constructor(
    db: Database,
    private readonly loops: LoopQuery,
  ) {
    super(db);
  }

  /** 오늘의 루프 일 열기 (서버 자신). 이미 있으면 null */
  open(
    actor: Actor,
    spaceId: string,
    kind: LoopRunKind,
    batch: readonly JudgeBatchLine[],
    now: Date,
    result: Readonly<Record<string, unknown>> = {},
  ): Promise<LoopRun | null> {
    actor.assertOwnerOrSystem();
    const day = LoopQuery.day(now);
    return this.transaction(async (tx) => {
      const runs = new LoopRunRepository(tx);
      if (await runs.ofDay(spaceId, kind, day)) return null;
      const run = LoopRun.open({ spaceId, kind, day, batch, result }, now);
      await runs.save(run);
      return run;
    });
  }

  /** 지금 돌리기 (관리자): 판정은 표본이 있어야, 제안은 끝나지 않은 견주기가 없어야 */
  async runNow(actor: Actor, req: RunNowInput): Promise<LoopRunView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    const { trial } = await this.loops.today(actor, spaceId, LoopQuery.day(now));
    if (req.kind === 'tune' && trial !== null)
      throw new Conflict('끝나지 않은 견주기가 있어요').because('trial_open');
    const batch = req.kind === 'judge' ? await this.loops.judgeSample(actor, spaceId, now) : [];
    if (req.kind === 'judge' && batch.length === 0)
      throw new RuleViolation('판정할 카드가 없어요').because('nothing_to_judge');
    const run = await this.open(actor, spaceId, req.kind, batch, now);
    if (!run) throw new Conflict('오늘 이미 돌렸어요').because('already_ran');
    return run.view();
  }

  /** 끝을 적는다 (서버 자신): 한 것이 있으면 done, 없으면 failed */
  settle(
    actor: Actor,
    spaceId: string,
    runId: string,
    did: boolean,
    result: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const runs = new LoopRunRepository(tx);
      const run = await runs.lock(spaceId, runId);
      run.settle(did, result, new Date());
      await runs.save(run);
    });
  }
}
