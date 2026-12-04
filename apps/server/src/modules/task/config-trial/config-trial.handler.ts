import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ConfigTrialRunService } from './config-trial-run.service';

// 설정 견주기의 시범 (P7): 일이 끝날 때마다(task.task.changed done · failed) 시범 중인 견주기를 판정한다.
// 골든 비교의 판정은 GoldenHandler가 골든 일이 정해질 때 부른다 (ConfigTrialRunService.settle)
@Injectable()
export class ConfigTrialHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['task.task.changed'];

  constructor(private readonly runs: ConfigTrialRunService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { status } = event.data;
    if (status !== 'done' && status !== 'failed') return;
    await this.runs.judge(new SystemActor(), event.spaceId);
  }
}
