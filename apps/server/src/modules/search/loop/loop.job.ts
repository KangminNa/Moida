import { Injectable, Logger } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { RuleService } from '../rule/rule.service';
import type { LoopRunRow, TrialRow } from '../search.tables';
import { SearchBench } from '../trial/search-bench.query';
import { Trial } from '../trial/trial';
import { TrialService } from '../trial/trial.service';
import { TrialRules } from '../trial/trial-rules.policy';
import { LoopQuery } from './loop.query';
import { LoopService } from './loop.service';
import { LoopRun } from './loop-run';

// 발전 루프의 하루 (docs/검색.md 6장 · 13c, EVERY_MS마다, 두 번 불려도 같게). 공간마다:
//   ① 판정 일: 오늘 것이 없고 표본이 있으면 연다. 열린 것은 표본을 다 판정했거나 시간이 지나면 끝을 적는다
//   ② 제안 일: 오늘 판정이 끝났고(또는 표본이 없고) 끝나지 않은 견주기가 없으면 연다. AI가 견주기를 열었거나 시간이 지나면 끝
//   ⑥ 세기: 오늘 것이 없고 어제부터 판정이 있으면 규칙마다 도움 · 해로움 (AI 없음)
//   ③ 견주기 중인 것은 다시 찾아 결과를 적고, ④ 시범 중인 것은 신호가 모였거나 날이 다 되면 판정을 적는다
@Injectable()
export class SearchLoopJob extends BaseJob {
  static readonly EVERY_MS = 10 * 60_000;
  readonly name = 'search.loop';
  private readonly logger = new Logger(SearchLoopJob.name);

  constructor(
    private readonly loops: LoopQuery,
    private readonly runs: LoopService,
    private readonly bench: SearchBench,
    private readonly trials: TrialService,
    private readonly rules: RuleService,
  ) {
    super();
  }

  async run(): Promise<void> {
    const system = new SystemActor();
    const now = new Date();
    for (const spaceId of await this.loops.spaces(system, now)) {
      try {
        await this.tick(system, spaceId, now);
      } catch (error) {
        this.logger.warn(`검색 루프 ${spaceId}: ${error instanceof Error ? error.message : error}`);
      }
    }
  }

  private async tick(system: SystemActor, spaceId: string, now: Date): Promise<void> {
    const { runs, trial } = await this.loops.today(system, spaceId, LoopQuery.day(now));
    const judge = await this.settleJudge(system, spaceId, runs.get('judge') ?? null, now);
    const tune = runs.get('tune') ?? null;
    if (tune?.status === 'open') await this.settleTune(system, spaceId, tune, now);
    if (!tune && trial === null && judge !== 'open')
      await this.runs.open(system, spaceId, 'tune', [], now);
    if (!runs.get('credit') && (await this.loops.judgedRecently(system, spaceId, now))) {
      const run = await this.runs.open(system, spaceId, 'credit', [], now);
      if (run) {
        const credits = await this.bench.credit(system, spaceId, now);
        const retired = await this.rules.credit(system, spaceId, credits);
        await this.runs.settle(system, spaceId, run.id, true, { rules: credits.length, retired });
      }
    }
    if (trial) await this.advance(system, trial, now);
  }

  /** 판정 일: 없으면 표본으로 열고, 열린 것은 끝을 본다. 오늘 판정의 상태 (표본이 없으면 'none') */
  private async settleJudge(
    system: SystemActor,
    spaceId: string,
    judge: LoopRunRow | null,
    now: Date,
  ): Promise<'open' | 'over' | 'none'> {
    if (!judge) {
      const batch = await this.loops.judgeSample(system, spaceId, now);
      if (batch.length === 0) return 'none';
      await this.runs.open(system, spaceId, 'judge', batch, now);
      return 'open';
    }
    if (judge.status !== 'open') return 'over';
    const done = await this.loops.doneSince(system, spaceId, judge.created_at);
    if (!LoopRun.restore(judge).judgeOver(done.judgments, now)) return 'open';
    await this.runs.settle(system, spaceId, judge.id, done.judgments > 0, {
      judged: done.judgments,
    });
    return 'over';
  }

  /** 제안 일: AI가 견주기를 열었으면 done, 시간이 지나면 제안 없이 done */
  private async settleTune(
    system: SystemActor,
    spaceId: string,
    tune: LoopRunRow,
    now: Date,
  ): Promise<void> {
    const done = await this.loops.doneSince(system, spaceId, tune.created_at);
    if (!LoopRun.restore(tune).tuneOver(done.trialId, now)) return;
    await this.runs.settle(system, spaceId, tune.id, true, { trialId: done.trialId });
  }

  /** 견주기 · 시범을 한 걸음 */
  private async advance(system: SystemActor, trial: TrialRow, now: Date): Promise<void> {
    if (trial.status === 'comparing') {
      const lines = await this.bench.compare(system, trial, now);
      await this.trials.compared(system, trial.space_id, trial.id, TrialRules.compare(lines));
      return;
    }
    if (trial.status !== 'piloting') return;
    const signals = await this.loops.signals(system, trial.id);
    const startedAt = Trial.restore(trial).pilotStartedAt;
    if (TrialRules.pilotOver(signals.now, signals.pilot, startedAt, now))
      await this.trials.piloted(system, trial.space_id, trial.id, signals);
  }
}
