import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CapabilityRegistry, CoreWorkers } from '../platform';
import { GoldenController } from './golden/golden.api';
import { GoldenHandler } from './golden/golden.handler';
import { GoldenQuery } from './golden/golden.query';
import { GoldenService } from './golden/golden.service';
import { GoldenProposeCapability } from './golden/golden-propose.capability';
import { SkillTrialService } from './skill-draft/skill-trial.service';

// 골든 과제 (Moda 2 S4a, docs/운영.md 6장 · D10)를 모듈에 잇는다 (task.module이 길어지지 않게 TaskProfile처럼 따로):
// 관리자의 콘솔(api/golden), Moda의 후보 올리기(능력 task.golden.propose), 끝난 일마다 채점 · 매주 묶음 · 후보 고르기(GoldenHandler)
@Injectable()
export class TaskGolden implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskGolden,
    GoldenQuery,
    GoldenService,
    GoldenHandler,
    GoldenProposeCapability,
    SkillTrialService,
  ] as const;
  static readonly CONTROLLERS = [GoldenController] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly handler: GoldenHandler,
    private readonly capabilities: CapabilityRegistry,
    private readonly propose: GoldenProposeCapability,
  ) {}

  onModuleInit(): void {
    for (const topic of GoldenHandler.TOPICS) this.workers.on(topic, this.handler);
    this.capabilities.register(this.propose);
  }
}
