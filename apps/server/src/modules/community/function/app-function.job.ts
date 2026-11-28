import { Injectable } from '@nestjs/common';
import { BaseDueJob, BaseJob, SystemActor } from '../../platform';
import { AppFunctionQuery } from './app-function.query';
import { AppFunctionSetRepository } from './app-function.repository';
import { AppFunctionService } from './app-function.service';
import { FunctionCallService } from './function-call.service';

// 앱 함수의 스케줄 (docs/앱함수.md 4장): 함수 묶음의 다음 스케줄(next_due_at)이 가장 이른 때에 깬다.
// 묶음을 맞추거나 부른 뒤 다음 때가 바뀌면 저장소가 같은 트랜잭션에서 깨운다 (AppFunctionSetRepository.dueWake)
@Injectable()
export class AppFunctionDueJob extends BaseDueJob {
  readonly name = AppFunctionSetRepository.DUE_JOB;

  constructor(
    private readonly calls: FunctionCallService,
    private readonly query: AppFunctionQuery,
  ) {
    super();
  }

  async run(now: Date): Promise<Date | null> {
    const system = new SystemActor();
    await this.calls.runDue(system, now);
    return this.query.nextDue(system);
  }
}

// 보관 기간(30일)이 지난 호출 기록을 지운다 (하루에 한 번)
@Injectable()
export class AppFunctionCallTrimJob extends BaseJob {
  static readonly EVERY_MS = 24 * 60 * 60 * 1000;
  readonly name = 'community.function-calls.trim';

  constructor(private readonly functions: AppFunctionService) {
    super();
  }

  async run(): Promise<void> {
    await this.functions.trim(new SystemActor(), new Date());
  }
}
