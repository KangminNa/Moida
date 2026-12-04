import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CapabilityRegistry, CoreWorkers } from '../platform';
import { ConfigScoutService } from './config-trial/config-scout.service';
import { ConfigTrialController } from './config-trial/config-trial.api';
import { ConfigTrialHandler } from './config-trial/config-trial.handler';
import { ConfigTrialQuery } from './config-trial/config-trial.query';
import { ConfigTrialService } from './config-trial/config-trial.service';
import { ConfigTrialProposeCapability } from './config-trial/config-trial-propose.capability';
import { ConfigTrialRunService } from './config-trial/config-trial-run.service';

// 설정 견주기 (docs/운영.md 13.5 P7 · D27)를 모듈에 잇는다 (TaskGolden처럼 따로): 관리자의 콘솔(api/config-trials),
// Moda의 제안(능력 task.trial.propose), 끝난 일마다 시범 판정(ConfigTrialHandler). 골든 비교의 판정과
// 주마다 제안 살피기(ConfigScoutService)는 GoldenHandler가 부른다
@Injectable()
export class TaskTrials implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskTrials,
    ConfigTrialQuery,
    ConfigTrialService,
    ConfigTrialRunService,
    ConfigTrialHandler,
    ConfigTrialProposeCapability,
    ConfigScoutService,
  ] as const;
  static readonly CONTROLLERS = [ConfigTrialController] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly handler: ConfigTrialHandler,
    private readonly capabilities: CapabilityRegistry,
    private readonly propose: ConfigTrialProposeCapability,
  ) {}

  onModuleInit(): void {
    for (const topic of ConfigTrialHandler.TOPICS) this.workers.on(topic, this.handler);
    this.capabilities.register(this.propose);
  }
}
