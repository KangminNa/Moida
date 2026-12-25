import { Injectable } from '@nestjs/common';
import { SystemActor } from '../base/actor';
import { BaseJob } from '../base/base-job';
import { SpentRecordService } from './spent-record.service';

// 다 쓴 처리 기록을 지운다. 반복 작업은 뜬 뒤 한 간격이 지나야 처음 돌아서, 자주 배포해도 돌게 한 시간마다. 두 번 돌아도 같다
@Injectable()
export class SpentRecordPurgeJob extends BaseJob {
  static readonly EVERY_MS = 60 * 60 * 1000;
  readonly name = 'platform.spent-record-purge';

  constructor(private readonly records: SpentRecordService) {
    super();
  }

  async run(): Promise<void> {
    await this.records.purge(new SystemActor(), new Date());
  }
}
