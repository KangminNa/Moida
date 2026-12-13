import { Injectable } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { SelfFixService } from './self-fix.service';

// 10분마다: 고치기를 켠 프로젝트에 모인 오류를 Moda에게 맡긴다 (2026-12-12). 두 번 돌아도 같다 (요청 id)
@Injectable()
export class SelfFixJob extends BaseJob {
  static readonly EVERY_MS = 600_000;
  readonly name = 'task.self-fix';

  constructor(private readonly fixes: SelfFixService) {
    super();
  }

  async run(): Promise<void> {
    await this.fixes.offer(new SystemActor(), new Date());
  }
}
