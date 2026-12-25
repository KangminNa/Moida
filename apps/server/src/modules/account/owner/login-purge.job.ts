import { Injectable } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { LoginPurgeService } from './login-purge.service';

// 끝난 로그인을 지운다. 한 시간마다 (SpentRecordPurgeJob과 같은 까닭). 두 번 돌아도 같다
@Injectable()
export class LoginPurgeJob extends BaseJob {
  static readonly EVERY_MS = 60 * 60 * 1000;
  readonly name = 'account.login-purge';

  constructor(private readonly logins: LoginPurgeService) {
    super();
  }

  async run(): Promise<void> {
    await this.logins.purge(new SystemActor(), new Date());
  }
}
