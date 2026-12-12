import { Injectable } from '@nestjs/common';
import { SystemActor } from '../base/actor';
import { BaseJob } from '../base/base-job';
import { ErrorMarkService } from './error-mark.service';

// 한 시간마다: 고치는 중(fixing)인 오류 가운데 배포 뒤 조용한 것을 고친 것으로 (스스로 고치기, 2026-12-12).
// 배포는 서버가 하지 않아 모른다: 고치기 시작한 뒤 이 프로세스가 새로 떴고 그 뒤로 하루 동안 한 번도 나지 않았으면 고친 것으로 본다.
// 그냥 다시 띄운 것이었어도 또 나면 다시 열려 Moda에게 간다 (ErrorMarkLog). 두 번 돌아도 같다
@Injectable()
export class ErrorMarkQuietJob extends BaseJob {
  static readonly EVERY_MS = 3_600_000;
  static readonly QUIET_MS = 86_400_000;
  readonly name = 'platform.error-mark-quiet';
  /** 이 프로세스가 뜬 때 */
  private readonly started = new Date();

  constructor(private readonly marks: ErrorMarkService) {
    super();
  }

  async run(): Promise<void> {
    await this.marks.quiet(new SystemActor(), new Date(), this.started, ErrorMarkQuietJob.QUIET_MS);
  }
}
