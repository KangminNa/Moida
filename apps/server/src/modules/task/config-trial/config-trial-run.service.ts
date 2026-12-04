import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  NoticeKind,
  Notices,
  type Sql,
  SystemActor,
} from '../../platform';
import { GoldenQuery } from '../golden/golden.query';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { TaskScore } from '../task/task-score.policy';
import { TaskNotices } from '../task-notices';
import type { ConfigTrial } from './config-trial';
import { ConfigTrials } from './config-trial.policy';
import { ConfigTrialRepository } from './config-trial.repository';

// 설정 견주기의 판정 (docs/운영.md 13.5 P7, 규칙은 ConfigTrials · SkillPilot): 골든 일이 정해질 때마다(GoldenHandler) 그 견주기의
// 두 쪽이 모두 정해졌으면 pass^k · 토큰을 견줘 시범 · 반영 대기 · 내림으로(settle), 일이 끝날 때마다(ConfigTrialHandler) 시범 중인
// 견주기를 시범 몫과 나머지의 한 번에 통과한 몫으로 견준다(judge). 반영은 하지 않는다 (관리자의 adopt). 두 번 불려도 같다
@Injectable()
export class ConfigTrialRunService extends BaseService {
  constructor(
    db: Database,
    private readonly golden: GoldenQuery,
  ) {
    super(db);
  }

  /** 골든 일 하나가 정해졌다: 설정 견주기의 일이면 판정한다 */
  async settle(actor: Actor, spaceId: string, requestId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const trialId = ConfigTrials.trialOf(requestId);
    if (trialId === null) return;
    const rows = await this.golden.trialRuns(actor, spaceId, ConfigTrials.batch(trialId, ''));
    const now = new Date();
    await this.transaction(async (tx) => {
      const repo = new ConfigTrialRepository(tx);
      const trial = await repo.lock(spaceId, trialId);
      if (!trial.running) return;
      const outcome = ConfigTrials.outcome(
        rows,
        await repo.tokensOf(spaceId, trialId),
        trial.costMargin,
      );
      if (outcome === null) return;
      trial.settle(outcome, now);
      await repo.save(trial);
      const title = !outcome.won
        ? `설정 견주기를 내렸어요: ${ConfigTrialRunService.label(trial)} (pass^k ${outcome.passK.new}% · 지금 ${outcome.passK.now}%)`
        : trial.piloting
          ? `${ConfigTrialRunService.label(trial)}이 골든 과제에서 지금 설정 이상이라 일의 ${SkillPilot.SHARE}%에 시범으로 써요`
          : `${ConfigTrialRunService.label(trial)}이 골든 과제에서 이겼어요. 설정 › 에이전트 › 견주기에서 반영할 수 있어요`;
      await ConfigTrialRunService.notice(tx, spaceId, trial, title);
    });
  }

  /** 시범 중인 견주기를 판정한다 (일이 끝날 때마다) */
  async judge(actor: Actor, spaceId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const now = new Date();
    await this.transaction(async (tx) => {
      const repo = new ConfigTrialRepository(tx);
      for (const row of await repo.piloting(spaceId)) {
        const counts = await repo.pilotCounts(row);
        const decision = SkillPilot.decide(
          counts.pilot,
          counts.now,
          row.pilot_started_at ?? row.created_at,
          now,
        );
        if (decision === 'wait') continue;
        const trial = await repo.lock(spaceId, row.id);
        if (!trial.piloting) continue;
        const rates = { pilot: TaskScore.rate(counts.pilot), now: TaskScore.rate(counts.now) };
        trial.judgePilot(decision, rates, now);
        await repo.save(trial);
        const title =
          decision === 'promote'
            ? `${ConfigTrialRunService.label(trial)}이 시범에서도 나쁘지 않았어요. 설정 › 에이전트 › 견주기에서 반영할 수 있어요`
            : `설정 견주기를 내렸어요: ${ConfigTrialRunService.label(trial)} (시범 ${rates.pilot ?? '-'}% · 지금 ${rates.now ?? '-'}%)`;
        await ConfigTrialRunService.notice(tx, spaceId, trial, title);
      }
    });
  }

  private static label(trial: ConfigTrial): string {
    const kind = {
      engine: '엔진',
      model: '모델',
      connector: '커넥터',
      prompt: '지시문 틀 버전',
      tool_text: '도구 설명',
    }[trial.kind];
    return `${kind} ${trial.candidate}`;
  }

  /** 기록만 알림 (견주기마다 한 묶음) */
  private static notice(
    tx: Sql,
    spaceId: string,
    trial: ConfigTrial,
    title: string,
  ): Promise<unknown> {
    return new Notices(tx).post({
      space_id: spaceId,
      kind: TaskNotices.CONFIG_TRIAL,
      severity: NoticeKind.LOG,
      title: title.slice(0, 200),
      body: null,
      link: '/admin/trials',
      group_key: `config-trial:${trial.id}`,
      data: { trialId: trial.id },
    });
  }
}
